package ws

import (
	"errors"
	"net/http"
	"net/netip"
)

// clientIPHeader is overwritten by Cloudflare on every request, so callers cannot fake it.
const clientIPHeader = "CF-Connecting-IP"

// errNoClientIP means the request has no single, valid client address.
var errNoClientIP = errors.New("no valid client ip")

// clientIP returns the caller's address; localDev allows a direct connection without Cloudflare.
func clientIP(r *http.Request, localDev bool) (netip.Addr, error) {
	values := r.Header.Values(clientIPHeader)
	if len(values) == 0 && localDev {
		addr, err := netip.ParseAddrPort(r.RemoteAddr)
		if err != nil {
			return netip.Addr{}, errNoClientIP
		}
		return limitKey(addr.Addr()), nil
	}
	// Never fall back in production: every user would share the proxy's address.
	if len(values) != 1 {
		return netip.Addr{}, errNoClientIP
	}
	addr, err := netip.ParseAddr(values[0])
	if err != nil {
		return netip.Addr{}, errNoClientIP
	}
	return limitKey(addr), nil
}

// limitKey groups IPv6 addresses by /64, because one home or phone controls that whole range.
func limitKey(addr netip.Addr) netip.Addr {
	addr = addr.Unmap().WithZone("")
	if addr.Is4() {
		return addr
	}
	prefix, err := addr.Prefix(64)
	if err != nil {
		return addr
	}
	return prefix.Addr()
}
