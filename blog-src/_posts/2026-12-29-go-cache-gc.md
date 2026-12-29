---
layout: post
title: "How to cache 4 GiB in Go without making the garbage collector scan it"
authors:
  - Evgenii Orlov
thumb: cover.png
image: cover.png
excerpt: "Filling LynxDB’s 4 GiB cache with 47,104 blocks added 350 KiB to Go’s scannable heap. The cache locates each block with a 32-bit slot ID."
tags: ["Engine", "Go", "Garbage collection"]
---

A 4 GiB cache holds 16,384 blocks of 256 KiB each. Shrink the blocks to 4 KiB and you can fit 1,048,576 of them. Smaller blocks save bandwidth when a query needs only the first page.

Where are you going to keep the million slice headers?

In LynxDB, the [L1 cache holds byte ranges fetched from S3](/blog/s3-storage/#where-five-requests-go). A query can borrow a block, inspect it and give it back without copying the contents. The low six bits of the block’s ID tell us where to look inside a 4 MiB slab.

## One allocation, a million pointers

Start with one large allocation on a 64-bit machine.

```go
buf := make([]byte, 4<<30)
```

The standard Go runtime can already skip the entire backing array when looking for pointers. The slice header has a pointer to the array, a length and a capacity. Once the collector reaches the array, it knows from the element type that there are no more pointers to follow. Even if eight consecutive bytes happen to encode a valid heap address, they’re still bytes.

You can see the decision in [the runtime allocator](https://go.dev/src/runtime/malloc.go). Look for the call to `allocLarge` and the test for `typ.Pointers()`. The runtime calls pointer-free storage *noscan*.

Now keep one slice per 4 KiB block in a directory.

```go
const blockSize = 4 << 10
views := make([][]byte, len(buf)/blockSize)
for i := range views {
    lo := i * blockSize
    hi := lo + blockSize
    views[i] = buf[lo:hi:hi]
}
```

No payload bytes moved. Every assignment put a new pointer into the directory’s backing array. On amd64 each entry occupies 24 bytes, eight of which hold a pointer.

| Block size | Entries in 4 GiB | Directory size |
|---|---:|---:|
| 256 KiB | 16,384 | 384 KiB |
| 64 KiB | 65,536 | 1.5 MiB |
| 4 KiB | 1,048,576 | 24 MiB |

All those pointers can point into the very same allocation. The collector still has to find the pointers in the directory. It only needs to mark the destination once per collection.

An allocation count misses this difference. The directory takes one allocation whether it holds 16,384 entries or a million.

## Replace pointers with coordinates

To isolate the cost of the directory, I split the payload into 4 MiB chunks called slabs. Both versions keep the same `[][]byte` of slabs alive. Only the per-block directory changes.

```go
// Three machine words per block in either layout.
views := make([][]byte, n)  // pointer, length, capacity
coords := make([][3]int, n) // slab number, offset, length
```

<figure class="fig" data-animate>
<div class="fig-panel">
<div class="fig-head"><b>One million blocks, two directories</b><span>4 KiB per block</span></div>
<div class="fig-cols">
<div class="fig-ladder" style="--ladder:minmax(0,1fr)">
<div class="fig-box"><b>Slice headers</b><span>Pointer · length · capacity</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>24 bytes per entry</b><span>1,048,576 pointers</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>24 MiB scannable</b><span>One pointer per slice</span></div>
</div>
<div class="fig-ladder" style="--ladder:minmax(0,1fr)">
<div class="fig-box"><b>Coordinates</b><span>Slab · offset · length</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>24 bytes per entry</b><span>Zero pointers</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box is-none"><b>0 B scannable</b><span>Only integers</span></div>
</div>
</div>
<div class="fig-box"><b>Shared slab directory</b><span>1,024 slice headers keep 4 GiB of pointer-free storage alive.</span></div>
</div>
<figcaption>Both block directories occupy 24 MiB on amd64. Only the slice directory contains pointers. Both designs also keep a separate list of slabs.</figcaption>
</figure>

The second layout locates a block by indexing into the slab list. All three words are integers. The example deliberately spends 24 bytes per entry even though we could pack the coordinates more tightly. Otherwise we’d be measuring two changes at once.

I ran each layout in three fresh processes on Linux/amd64 with Go 1.27.5 and `GOMAXPROCS=2`. With 4 GiB of payload, I measured the increase in live heap (`/gc/heap/live:bytes`) and scannable heap (`/gc/scan/heap:bytes`) over each process’s baseline. The table shows the medians. The [raw measurements](results.csv) also include the 256 MiB runs.

| Block, metric | Slices | Coordinates |
|---|---:|---:|
| 256 KiB, live | 4,096.4 MiB | 4,096.4 MiB |
| 256 KiB, scan | 410.6 KiB | 26.7 KiB |
| 4 KiB, live | 4,120.0 MiB | 4,120.0 MiB |
| 4 KiB, scan | 24,601.1 KiB | 26.8 KiB |

<figure class="fig" data-animate>
<div class="fig-panel">
<div class="fig-group">
<div class="fig-head"><b>Live heap increase</b><span>MiB</span></div>
<ol class="fig-bars">
<li class="fig-bar"><span>Slices</span><span class="fig-track"><i style="--w: 93.64%"></i></span><b>4,120.0</b></li>
<li class="fig-bar is-lx"><span>Coordinates</span><span class="fig-track"><i style="--w: 93.64%"></i></span><b>4,120.0</b></li>
</ol>
<div class="fig-axis" aria-hidden="true"><span><i style="--x: 0%">0</i><i class="fig-wide" style="--x: 25%">1,100</i><i class="fig-wide" style="--x: 50%">2,200</i><i class="fig-wide" style="--x: 75%">3,300</i><i style="--x: 100%">4,400</i></span></div>
</div>
<div class="fig-group">
<div class="fig-head"><b>Scannable heap increase</b><span>KiB</span></div>
<ol class="fig-bars">
<li class="fig-bar"><span>Slices</span><span class="fig-track"><i style="--w: 94.62%"></i></span><b>24,601.1</b></li>
<li class="fig-bar is-lx"><span>Coordinates</span><span class="fig-track"><i style="--w: 0.10%"></i></span><b>26.8</b></li>
</ol>
<div class="fig-axis" aria-hidden="true"><span><i style="--x: 0%">0</i><i class="fig-wide" style="--x: 25%">6,500</i><i class="fig-wide" style="--x: 50%">13,000</i><i class="fig-wide" style="--x: 75%">19,500</i><i style="--x: 100%">26,000</i></span></div>
</div>
</div>
<figcaption>4 GiB of payload in 4 KiB blocks. Each value is the median of three processes. The 26.8 KiB bar is drawn at the minimum visible width.</figcaption>
</figure>

For 256 KiB blocks, the difference in scannable heap is **383.9 KiB**, almost exactly the 384 KiB we predicted for 16,384 slice headers.

The 4 KiB case explains a subtlety in [Go’s runtime metrics](https://pkg.go.dev/runtime/metrics#hdr-Supported_metrics). A million pointers occupy 8 MiB. Why did the metric move by roughly 24 MiB? `/gc/scan/heap:bytes` reports the extent of scannable heap space. The pointer in each slice header makes the array scannable almost to its end. The runtime has type information to distinguish pointers from lengths and capacities.

The remaining 27 KiB makes sense too. We kept 1,024 slab headers in both versions. Those alone account for 24 KiB before allocator rounding and other process-wide changes.

## How LynxDB decodes slot ID 467

I chose 467 arbitrarily for this example. Like any slot ID, it tells LynxDB which slab holds the block and where the block starts within that slab.

A slab is exactly 4 MiB and the smallest slot is 64 KiB. That gives us 64 possible starting positions, so the position fits in six bits.

Each of the cache’s 64 shards has its own slab directory. Within a shard, a hash bucket holds a hash and a 32-bit ID. This example combines the write and read paths and omits locking and key checks.

```go
id := (uint32(p) << 6) | uint32(slot)

// Decode the ID on lookup.
page := id >> 6
position := id & 63
meta := &s.metaPages[page][position]
off := int(position) << 16
end := off + int(meta.dataLen)
view := s.slabBufs[page][off:end:end]
```

Dividing 467 by 64 gives 7 with a remainder of 19. The right shift gives us the quotient (slab 7), and the mask gives us the remainder (slot 19). Multiply 19 by 65,536 and the first byte sits at offset 1,245,184. A metadata block can start there. A 256 KiB data block needs a whole frame, so it starts at a multiple of four slots.

<figure class="fig" data-animate>
<div class="fig-panel">
<div class="fig-head"><b>Decode slot ID 467</b><span>467 = 7 × 64 + 19</span></div>
<div class="fig-cols">
<div class="fig-ladder" style="--ladder:minmax(0,1fr)">
<div class="fig-box"><b>Slab number</b><span>467 &gt;&gt; 6</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>Slab 7</b><span>4 MiB of bytes</span></div>
</div>
<div class="fig-ladder" style="--ladder:minmax(0,1fr)">
<div class="fig-box"><b>Slot number</b><span>467 &amp; 63</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>Slot 19</b><span>19 × 64 KiB</span></div>
</div>
</div>
<div class="fig-group">
<div class="fig-head"><b>Inside slab 7</b><span>offset 1,245,184 B</span></div>
<div class="fig-strip is-dense" aria-hidden="true" style="--cols:64"><div class="fig-blocks"><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-read"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i></div></div>
<ul class="fig-legend is-row"><li><i class="is-read"></i>Selected slot</li><li><i class="is-skip"></i>Other slots</li></ul>
</div>
</div>
<figcaption>Each square represents 64 KiB. Slot 19 is the twentieth square because numbering starts at zero.</figcaption>
</figure>

Notice the last `end` in the slice expression. It caps the view at the end of the block. Appending a byte forces Go to allocate a new backing array instead of overwriting the next slot. A caller can still write through the slice, so readers must treat the contents as read-only.

The same design carries over to the bookkeeping. Each slot has a 64-byte record containing a value-type block key, a hash, a pin count, a frequency counter, a length, a generation and state flags. A page of 64 records takes 4 KiB and contains zero Go pointers. The shard keeps a pointer to that page.

That’s a useful place to look during code review. Adding a single `string` field for debugging would give every record a pointer, even if the field were usually empty. A size assertion catches a larger record. It can miss a pointer that replaces an equally sized integer.

## A slice can stay alive and still be wrong

Imagine a reader borrows slot 19 and hands the slice to a decoder. Meanwhile, the cache evicts that entry and fills slot 19 with another object. The decoder still holds a perfectly valid Go pointer. It’s reading somebody else’s data.

The GC can keep the slab alive. Only the cache knows when it’s safe to reuse the slot.

On a hit, `L1Cache.Get` takes a read lock on the relevant lane, checks the full key and slot state, then increments the pin count **before** dropping the lock. The returned handle owns that pin.

```go
h, ok := cache.Get(key)
if !ok {
    return errMiss
}
defer h.Release()
return decodeIntoOwnedResult(h.Data)
```

<figure class="fig" data-animate>
<div class="fig-panel">
<div class="fig-head"><b>What protects a borrowed block?</b><span>One reader, one eviction</span></div>
<div class="fig-cols">
<div class="fig-ladder" style="--ladder:minmax(0,1fr)">
<div class="fig-box"><b>Pin under the lock</b><span>Check key and state</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>Increment pin count</b><span>Then unlock</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>Reuse is blocked</b><span>Reader holds a pin</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>Decode and release</b><span>Reuse is safe</span></div>
</div>
<div class="fig-ladder" style="--ladder:minmax(0,1fr)">
<div class="fig-box"><b>Unlock too early</b><span>Check key and state</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>Unlock first</b><span>No reader pin yet</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>Slot can be reused</b><span>New bytes at the same address</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box is-none"><b>Pin arrives too late</b><span>Wrong block</span></div>
</div>
</div>
</div>
<figcaption>The first path shows LynxDB’s ordering. The second shows a possible race if we moved the increment outside the lock.</figcaption>
</figure>

Unlocking before pinning would let an eviction slip between the two operations. The decoder also has to finish using the bytes before `Release` runs. If it returns a subslice of `h.Data`, the caller gets an unprotected view. For an asynchronous reader, acquire an independent handle with `Retain` while the first one is valid, or copy the bytes you need.

## What the 350 KiB result measures

The [original LynxDB test report](https://github.com/lynxbase/lynxdb/pull/443) recorded these process-wide deltas on an Apple M5 Pro with 48 GiB of RAM, running Go 1.27.5 on macOS/arm64.

| L1 slabs | Blocks | Scannable heap |
|---|---:|---:|
| 512 MiB | 5,120 | 314 KiB |
| 4 GiB | 47,104 | 350 KiB |

The larger test fills each shard with ten slabs of 64 KiB index blocks and six slabs of 256 KiB columnar blocks. Across 64 shards that’s 40,960 index blocks plus 6,144 data blocks. The test checks the slab byte count, starts 32 goroutines repeatedly pinning index blocks and forces five collections.

The smaller test uses a different block mix. Subtracting the two results gives 36 KiB, but extrapolating that difference to a 64 GiB cache would be a guess. And the 27 KiB from our directory experiment leaves out the production cache’s shards, locks, eviction queues and readers.

To run the larger regression test from the LynxDB repository, use an isolated host with at least 24 GiB of physical memory. The test skips under the race detector and in short mode.

```shell
LYNXDB_TEST_4GIB=1 go test ./pkg/objstore/cache -count=1 -v \
  -run '^TestL1GCScanAndSTW4GiBUnder32ConcurrentQueries$'
```

Check the verbose output for `SKIP`. The test allows up to 2 MiB of additional scannable heap. The 350 KiB figure is one observed result.

## Try it with 256 MiB first

Save this program as `scan.go`. It uses only the Go standard library and writes to every 4 KiB of payload.

```go
package main

import (
	"flag"
	"fmt"
	"runtime"
	"runtime/metrics"
)

func sample() (int64, int64) {
	s := []metrics.Sample{
		{Name: "/gc/heap/live:bytes"},
		{Name: "/gc/scan/heap:bytes"},
	}
	runtime.GC()
	runtime.GC()
	metrics.Read(s)
	return int64(s[0].Value.Uint64()), int64(s[1].Value.Uint64())
}

func main() {
	mib := flag.Int("mib", 256, "payload MiB, multiple of 4")
	kib := flag.Int("kib", 4, "block KiB, divisor of 4096")
	views := flag.Bool("views", false, "store slice headers instead of integer triples")
	flag.Parse()
	if *mib < 4 || *mib > 4096 || *mib%4 != 0 || *kib <= 0 || 4096%*kib != 0 {
		panic("use 4..4096 MiB in multiples of 4 and a positive divisor of 4096 KiB")
	}
	const slab = 4 << 20
	size := *kib << 10
	n := (*mib / 4) * (slab / size)
	sample()
	l0, s0 := sample()
	pool := make([][]byte, *mib/4)
	for p := range pool {
		pool[p] = make([]byte, slab)
		for i := 0; i < slab; i += 4096 {
			pool[p][i] = 1
		}
	}
	var index any
	if *views {
		v := make([][]byte, n)
		for i := range v {
			p, off := i/(slab/size), i%(slab/size)*size
			v[i] = pool[p][off : off+size : off+size]
		}
		index = v
	} else {
		v := make([][3]int, n)
		for i := range v {
			p, off := i/(slab/size), i%(slab/size)*size
			v[i] = [3]int{p, off, size}
		}
		index = v
	}
	l1, s1 := sample()
	runtime.KeepAlive(pool)
	runtime.KeepAlive(index)
	fmt.Printf("%d,%d,%t,%d,%d,%d\n", *mib, *kib, *views, n, l1-l0, s1-s0)
}
```

The two `KeepAlive` calls keep the slabs and directory reachable through the final collections. Otherwise the compiler could mark the directory dead before we measure it.

Run each layout in a separate process so the first directory can’t affect the second measurement. Here’s one run with Go 1.27.5 on macOS/arm64.

```console
$ go build -o scan scan.go
$ GOMAXPROCS=2 ./scan -views=true
256,4,true,65536,270010112,1574568
$ GOMAXPROCS=2 ./scan -views=false
256,4,false,65536,270010112,1792
```

The columns are payload MiB, block KiB, whether the directory holds slices, block count, change in live bytes and change in scannable bytes. In this run the live heap grew by exactly the same amount in both processes. The last column differs by 1,572,776 bytes, about 1.5 MiB for 65,536 slice headers.

To reproduce the larger rows, add `-mib 4096 -kib 4` or `-mib 4096 -kib 256` to both runs on a machine with ample free memory.

## When I’d keep the slice headers

If my cache only held 16,384 large blocks, I’d happily spend 384 KiB on a directory of slices until a profile gave me a reason to do otherwise. For a database that already needs fixed slots for eviction and pinning, the integer ID earns its keep twice. It identifies the slot and keeps the directory pointer-free.

There’s still a 4 GiB bill to pay. The slabs count toward live heap and the runtime’s memory limit. With little headroom under `GOMEMLIMIT`, frequent collections can consume CPU while reclaiming very little. [Go’s GC guide](https://go.dev/doc/gc-guide) explains how heap growth and the memory limit interact.

Before changing a cache, I’d hold its byte budget constant and halve the block size. Watch live heap and scannable heap separately. If the second grows with the entry count, inspect the directory. Then measure GC CPU and query latency under the same workload. Those last two measurements tell you whether the change was worth shipping.
