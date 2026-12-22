package ws

import (
	"context"
	"fmt"
	"runtime"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/kritagya20/droplink/server/internal/config"
)

// After visitors are gone, memory in use and goroutines must return to where they were.
func TestNothingLeaksAfterVisitorsLeave(t *testing.T) {
	s := startHub(t, func(c *config.Config) {
		c.Limits.Room.CodeLife, c.Limits.Room.RoomLife = 100*time.Millisecond, 100*time.Millisecond
		c.Limits.NewRoomsPeriod = 100 * time.Millisecond
	})
	visit := func() {
		var wg sync.WaitGroup
		for i := range 100 {
			wg.Go(func() {
				conn, _, err := s.dial(t, allowedOrigin, fmt.Sprintf("10.0.%d.%d", i/250, i%250))
				if err != nil {
					t.Errorf("dial: %v", err)
					return
				}
				defer conn.CloseNow()
				ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer cancel()
				if err := conn.Write(ctx, websocket.MessageText, []byte(`{"v":1,"type":"create"}`)); err != nil {
					t.Errorf("write: %v", err)
				}
				if _, _, err := conn.Read(ctx); err != nil {
					t.Errorf("read: %v", err)
				}
			})
		}
		wg.Wait()
		waitFor(t, func() bool { return s.hub.conns.Total() == 0 })
		time.Sleep(120 * time.Millisecond)
		s.hub.rooms.RemoveExpired()
		s.hub.newRooms.RemoveOld()
	}
	// measure returns bytes really in use and running goroutines.
	measure := func() (uint64, int) {
		s.logs.clear()
		runtime.GC()
		runtime.GC()
		var m runtime.MemStats
		runtime.ReadMemStats(&m)
		return m.HeapAlloc, runtime.NumGoroutine()
	}

	visit()
	heapBefore, goroutinesBefore := measure()
	for range 12 {
		visit()
	}
	waitFor(t, func() bool { return runtime.NumGoroutine() <= goroutinesBefore+5 })
	heapAfter, goroutinesAfter := measure()
	t.Logf("heap %d KB then %d KB, goroutines %d then %d", heapBefore/1024, heapAfter/1024, goroutinesBefore, goroutinesAfter)
	// 1,200 visitors leaking even 1 KB each would add 1.2 MB.
	if heapAfter > heapBefore+1<<20 {
		t.Fatalf("memory in use grew from %d to %d bytes", heapBefore, heapAfter)
	}
}
