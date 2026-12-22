// Command attack floods a local copy of the server and checks that every limit holds.
package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"flag"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// origin must be the only entry in the server's ALLOWED_ORIGINS.
const origin = "http://localhost:5173"

var (
	target = flag.String("url", "ws://127.0.0.1:8080/ws", "local server to attack")
	pid    = flag.Int("pid", 0, "server process, to measure its memory")
	rounds = flag.Int("rounds", 12, "how many times to repeat every attack")
	wait   = flag.Duration("wait", 3*time.Second, "pause between rounds, longer than the server's LIMIT_CODE_LIFE")
)

// main runs every attack several times and exits with 1 if any limit broke.
func main() {
	flag.Parse()
	// Only ever attack this computer.
	u, err := url.Parse(*target)
	if err != nil || (u.Hostname() != "127.0.0.1" && u.Hostname() != "localhost") {
		fmt.Println("refusing: this tool only attacks a server on this computer")
		os.Exit(2)
	}
	if *pid == 0 {
		fmt.Println("-pid is needed to measure memory")
		os.Exit(2)
	}

	fmt.Printf("memory before: %d MB\n", memoryMB())
	var after []int
	failed := false
	for round := range *rounds {
		fmt.Printf("\nround %d\n", round+1)
		check(&failed, "60 connections from one IP: opened", floodConnections(60, func(int) string { return ip(round, 1, 1) }), 20, 20)
		check(&failed, "2,100 connections from 2,100 IPs: opened", floodConnections(2100, func(i int) string { return ip(round, 2+i/250, i%250) }), 2000, 2000)
		check(&failed, "30 code guesses from one IP: answered", guessCodes(round, 30), 10, 10)
		check(&failed, "400 broken messages: survived", brokenMessages(round, 400), 0, 0)
		if err := honestPair(round); err != nil {
			failed = true
			fmt.Println("FAIL honest pair:", err)
		} else {
			fmt.Println("ok   an honest pair still connects")
		}
		// The honest pair may still hold one of the 1,000 places.
		check(&failed, "1,100 new rooms from 110 IPs: created", createRooms(round, 1100), 999, 1000)
		time.Sleep(*wait)
		after = append(after, memoryMB())
		fmt.Printf("     memory: %d MB\n", after[round])
	}

	// The first rounds fill buffers and tables; after that it must stop growing.
	half := len(after) / 2
	early, late := highest(after[:half]), highest(after[half:])
	fmt.Printf("\nhighest memory: %d MB in the first half, %d MB in the second\n", early, late)
	if late > early+early/5+5 {
		failed = true
		fmt.Println("FAIL memory keeps growing")
	}
	if failed {
		os.Exit(1)
	}
	fmt.Println("every limit held")
}

// check prints a count and fails if it is outside the expected range.
func check(failed *bool, what string, got, low, high int) {
	mark := "ok  "
	if got < low || got > high {
		mark, *failed = "FAIL", true
	}
	fmt.Printf("%s %s %d (expected %d to %d)\n", mark, what, got, low, high)
}

// ip makes a fake visitor address; only a localhost-only server accepts it.
func ip(round, group, n int) string {
	return fmt.Sprintf("10.%d.%d.%d", round, group, n)
}

// client resets connections on close, or thousands of finished ones would use up this computer's ports.
var client = &http.Client{Transport: &http.Transport{
	DisableKeepAlives: true,
	DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
		conn, err := (&net.Dialer{}).DialContext(ctx, network, addr)
		if tcp, ok := conn.(*net.TCPConn); ok {
			_ = tcp.SetLinger(0) // only a saving; the attack works without it
		}
		return conn, err
	},
}}

// dial opens a connection as the given visitor.
func dial(visitor string) (*websocket.Conn, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, *target, &websocket.DialOptions{
		HTTPClient: client,
		HTTPHeader: http.Header{"Origin": {origin}, "Cf-Connecting-Ip": {visitor}},
	})
	return conn, err
}

// ask sends text and returns the answer.
func ask(conn *websocket.Conn, text string) (map[string]any, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if text != "" {
		if err := conn.Write(ctx, websocket.MessageText, []byte(text)); err != nil {
			return nil, err
		}
	}
	_, data, err := conn.Read(ctx)
	if err != nil {
		return nil, err
	}
	var msg map[string]any
	return msg, json.Unmarshal(data, &msg)
}

// parallel runs work n times, at most 100 at once, and counts the successes.
func parallel(n int, work func(i int) bool) int {
	var (
		wg    sync.WaitGroup
		mu    sync.Mutex
		count int
		slots = make(chan struct{}, 100)
	)
	for i := range n {
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			if work(i) {
				mu.Lock()
				count++
				mu.Unlock()
			}
		})
	}
	wg.Wait()
	return count
}

// floodConnections opens n connections, holds them all, and returns how many opened.
func floodConnections(n int, visitor func(int) string) int {
	var mu sync.Mutex
	var held []*websocket.Conn
	opened := parallel(n, func(i int) bool {
		conn, err := dial(visitor(i))
		if err != nil {
			return false
		}
		mu.Lock()
		held = append(held, conn)
		mu.Unlock()
		return true
	})
	for _, conn := range held {
		conn.CloseNow()
	}
	time.Sleep(300 * time.Millisecond)
	return opened
}

// guessCodes tries random codes from one IP and returns how many got a real answer.
func guessCodes(round, n int) int {
	const letters = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	answered := 0
	for range n {
		conn, err := dial(ip(round, 50, 1))
		if err != nil {
			continue
		}
		code := make([]byte, 8)
		for i := range code {
			code[i] = letters[randomInt(len(letters))]
		}
		msg, err := ask(conn, `{"v":1,"type":"join","code":"`+string(code)+`"}`)
		if err == nil && msg["code"] != "too_many_joins" {
			answered++
		}
		conn.CloseNow()
	}
	return answered
}

// createRooms makes and abandons rooms from many IPs and returns how many were created.
func createRooms(round, n int) int {
	return parallel(n, func(i int) bool {
		conn, err := dial(ip(round, 60, i%110))
		if err != nil {
			return false
		}
		defer conn.CloseNow()
		msg, err := ask(conn, `{"v":1,"type":"create"}`)
		return err == nil && msg["type"] == "created"
	})
}

// brokenMessages sends junk and returns how many connections were not closed for it.
func brokenMessages(round, n int) int {
	valid := `{"v":1,"type":"join","code":"AB12CD34"}`
	return parallel(n, func(i int) bool {
		conn, err := dial(ip(round, 70+i/250, i%250))
		if err != nil {
			return true
		}
		defer conn.CloseNow()
		var text string
		switch i % 4 {
		case 0:
			junk := []byte(valid)
			junk[randomInt(len(junk)-12)] = byte(1 + randomInt(8))
			text = string(junk)
		case 1:
			text = valid[:randomInt(len(valid))]
		case 2:
			text = strings.Repeat("[", 16000)
		case 3:
			text = valid + strings.Repeat(" ", 17000)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		if err := conn.Write(ctx, websocket.MessageText, []byte(text)); err != nil {
			return false
		}
		for {
			if _, _, err := conn.Read(ctx); err != nil {
				return ctx.Err() != nil
			}
		}
	})
}

// honestPair checks that two normal visitors can still pair up when rooms are free.
func honestPair(round int) error {
	creator, err := dial(ip(round, 90, 1))
	if err != nil {
		return err
	}
	defer creator.CloseNow()
	created, err := ask(creator, `{"v":1,"type":"create"}`)
	if err != nil {
		return err
	}
	if created["code"] == "server_full" {
		return fmt.Errorf("server is full of abandoned rooms")
	}
	joiner, err := dial(ip(round, 90, 2))
	if err != nil {
		return err
	}
	defer joiner.CloseNow()
	if _, err := ask(joiner, fmt.Sprintf(`{"v":1,"type":"join","code":%q}`, created["code"])); err != nil {
		return err
	}
	request, err := ask(creator, "")
	if err != nil {
		return err
	}
	joined, err := ask(creator, fmt.Sprintf(`{"v":1,"type":"approve","request_id":%q}`, request["request_id"]))
	if err != nil {
		return err
	}
	if joined["type"] != "joined" {
		return fmt.Errorf("got %v", joined)
	}
	return nil
}

// memoryMB returns how much memory the server uses.
func memoryMB() int {
	out, err := exec.Command("ps", "-o", "rss=", "-p", strconv.Itoa(*pid)).Output()
	if err != nil {
		fmt.Println("cannot read the server's memory:", err)
		os.Exit(2)
	}
	kb, err := strconv.Atoi(strings.TrimSpace(string(out)))
	if err != nil {
		fmt.Println("cannot read the server's memory:", err)
		os.Exit(2)
	}
	return kb / 1024
}

// randomInt returns a random number from 0 up to, but not including, n.
func randomInt(n int) int {
	v, err := rand.Int(rand.Reader, big.NewInt(int64(n)))
	if err != nil {
		panic(err) // the system has no randomness, so nothing here can work
	}
	return int(v.Int64())
}

// highest returns the largest number.
func highest(values []int) int {
	top := 0
	for _, v := range values {
		top = max(top, v)
	}
	return top
}
