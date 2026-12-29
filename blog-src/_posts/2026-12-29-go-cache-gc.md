---
layout: post
title: "How to cache 4 GiB in Go without making the garbage collector scan it"
authors:
  - Evgenii Orlov
thumb: cover.png
image: cover.png
excerpt: "In a LynxDB test, filling a cache with 4 GiB of data added just 350 KiB to the part of memory that Go’s garbage collector scans for pointers. How can it skip the data itself?"
tags: ["Engine", "Go", "Garbage collection"]
---

Suppose you’re looking for a failed request in a log file stored on Amazon S3. LynxDB reads part of the file over the network and keeps a copy in RAM, the computer’s working memory. A moment later you run the same search with one more filter. If the copy is still there, the second query can read those bytes without another network request.

LynxDB calls this [first level of caching](/blog/s3-storage/#where-five-requests-go) L1. It needs both the bytes and a way to find them. The distinction explains the [350 KiB measurement](#what-the-350-kib-result-measures).

## Where a block lives in memory

A **block** is a consecutive range of bytes from the file. A **slot** is the space in RAM where the cache puts that block. When the cache runs out of room, it can discard a block and use the same slot for a different one. The original bytes remain on S3.

The cache keeps a **directory**, a table that maps each block to its slot. When the second query asks for the same range of the same file version, LynxDB looks it up in the directory. Finding the block there is a *cache hit*.

Memory sizes here use powers of two. A byte holds eight bits, each a zero or a one. A kibibyte (KiB) is 1,024 bytes. A mebibyte (MiB) is 1,024 KiB, and a gibibyte (GiB) is 1,024 MiB.

LynxDB sets aside memory in chunks called **slabs**. Each slab holds 4 MiB, or 4,096 KiB. LynxDB divides it into 16 equal regions called **frames**, each 256 KiB wide. A frame can hold one block of column data or four smaller blocks of 64 KiB each. LynxDB uses the smaller slots for indexes and metadata that tell a query which parts of the file to read.

<figure class="fig" data-animate>
<div class="fig-panel">
<div class="fig-group">
<div class="fig-head"><b>One 4 MiB slab in RAM</b><span>16 frames × 256 KiB</span></div>
<div class="fig-strip" aria-hidden="true" style="--cols:16"><div class="fig-blocks"><i class="is-read"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i></div></div>
</div>
<div class="fig-dash">
<div class="fig-dash__label">Two ways to use the highlighted frame</div>
<div class="fig-group">
<div class="fig-head"><b>Four index blocks</b><span>4 × 64 KiB</span></div>
<div class="fig-share" aria-hidden="true"><i class="is-read" style="--g:1"></i><i class="is-read" style="--g:1"></i><i class="is-read" style="--g:1"></i><i class="is-read" style="--g:1"></i></div>
</div>
<div class="fig-group">
<div class="fig-head"><b>One column data block</b><span>1 × 256 KiB</span></div>
<div class="fig-share" aria-hidden="true"><i class="is-read" style="--g:1"></i></div>
</div>
</div>
</div>
<figcaption>Each square is one frame. Using all 16 frames for index blocks gives 16 × 4 = 64 slots. Using them for column data gives 16 larger slots in the same 4 MiB.</figcaption>
</figure>

Go manages a region of memory called the **heap**. A **pointer** holds the address of some data in memory. The garbage collector (GC) follows pointers from the running program to find objects that are still reachable. It can reclaim the space occupied by objects it can no longer reach.

The bytes in a slab stay in use as long as the cache holds a pointer to them. Whether the collector also has to look *inside* the slab for more pointers depends on the type of data stored there.

## One allocation, a million pointers

For a simpler experiment, take the same 4 GiB budget as the LynxDB test and put all the bytes in one array. The code below asks Go to allocate that space on a 64-bit machine. Shifting 4 left by 30 bits gives 4 × 2³⁰ bytes, or 4 GiB.

```go
buf := make([]byte, 4<<30)
```

In Go a **slice** is a view into an array. The variable `buf` holds a small description of that view, called a slice header. It contains a pointer to the first byte, a length (how many bytes we can read) and a capacity (how far the slice can grow in place).

The GC follows the pointer in the header to keep the array alive. It knows that the array contains only bytes, so it can skip all 4 GiB when looking for more pointers. Even a sequence of bytes that happens to spell a valid address is still just data. [Go’s allocator](https://go.dev/src/runtime/malloc.go) calls this kind of storage *noscan*.

Now give every block its own slice. I’ll use 4 KiB blocks here to make the cost of the directory easy to see. That’s smaller than either block size in LynxDB. Shifting 4 left by 10 bits gives 4 × 1,024 bytes.

```go
const blockSize = 4 << 10
views := make([][]byte, len(buf)/blockSize)
for i := range views {
    lo := i * blockSize
    hi := lo + blockSize
    views[i] = buf[lo:hi:hi]
}
```

Each iteration takes the bytes from `lo` up to, but excluding, `hi`. The final `hi` limits the slice’s capacity to that block. The assignment copies only a header into the directory. On amd64, the 64-bit x86 architecture used for this experiment, the pointer, length and capacity each take eight bytes. A header takes 3 × 8 = 24 bytes.

Divide the 4,194,304 KiB in 4 GiB by the block size to get the entry count. At 4 KiB per block that’s 1,048,576 entries. Multiply by 24 bytes to get 25,165,824 bytes, or 24 MiB, for the directory alone.

| Block size | Entries in 4 GiB | Directory size |
|---|---:|---:|
| 256 KiB | 16,384 | 384 KiB |
| 64 KiB | 65,536 | 1.5 MiB |
| 4 KiB | 1,048,576 | 24 MiB |

All those pointers can point into the very same allocation. The collector still has to find the pointers in the directory. It only needs to mark the destination once per collection.

An allocation count misses this difference. The directory takes one allocation whether it holds 16,384 entries or a million.

## Replace pointers with coordinates

To measure the cost of those pointers, I split the data into 4 MiB slabs, just as LynxDB does. Both versions keep a list of slabs alive. With 4,096 MiB of data and 4 MiB per slab, the list needs 1,024 slice headers.

The difference is in the directory that locates individual blocks. Each run builds one of these two arrays, where `n` is the number of blocks.

```go
views := make([][]byte, n)  // pointer, length, capacity
coords := make([][3]int, n) // slab number, offset, length
```

An offset counts bytes from the start of a slab. Given the three integers in `coords`, a reader selects the slab, skips that many bytes and reads the specified length. On amd64 three integers take the same 24 bytes as a slice header. That keeps the size of the directory fixed while we change what the GC sees.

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
<figcaption>The calculated sizes here cover the block directory alone. The collector still has to follow the pointers in the shared list of slabs.</figcaption>
</figure>

The [experiment below](#try-it-with-256-mib-first) reads two [Go runtime metrics](https://pkg.go.dev/runtime/metrics#hdr-Supported_metrics) before allocating the slabs and again after filling the directory. Each reading follows two forced garbage collections.

- **Live** (`/gc/heap/live:bytes`) measures the space occupied by objects the last collection found reachable. It includes the data in the slabs.
- **Scan** (`/gc/scan/heap:bytes`) measures the heap space that can contain pointers. This is the *scannable heap*. To see how much time the collector spends scanning it, you can take a CPU profile.

I ran each combination of block size and directory layout in three fresh processes on Linux/amd64 with Go 1.27.5. I set `GOMAXPROCS=2` to let Go execute code on up to two CPUs at once. Each cell below is the median of the three increases over baseline, rounded to one decimal place, with 4 GiB of data.

| Block, metric | Slices | Coordinates |
|---|---:|---:|
| 256 KiB, live | 4,096.4 MiB | 4,096.4 MiB |
| 256 KiB, scan | 410.6 KiB | 26.7 KiB |
| 4 KiB, live | 4,120.0 MiB | 4,120.0 MiB |
| 4 KiB, scan | 24,601.1 KiB | 26.8 KiB |

For example, filter the [raw measurements](results.csv) to `mib=4096`, `kib=4` and `views=true`. The middle value of `scan_delta_B` after sorting the three readings is 25,191,576 bytes. Dividing by 1,024 gives 24,601.1 KiB.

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

The live heap numbers follow from the size of the directory. At 4 KiB per block, 4,096 MiB of data plus 24 MiB of headers or coordinates accounts for almost all of the 4,120 MiB. At 256 KiB per block the directory adds only 384 KiB, or 0.375 MiB.

For 256 KiB blocks, the difference in scannable heap is 410.6 − 26.7 = **383.9 KiB**, almost exactly the 384 KiB we predicted for 16,384 slice headers.

For 4 KiB blocks the difference is about 24 MiB. The pointers themselves take just 1,048,576 × 8 bytes, or 8 MiB. Why does the metric move by three times that? Each pointer is followed by two integers. The last pointer is close to the end of the array, so almost the entire array counts as scannable. Go uses type information to skip the integers when following pointers.

Even the coordinate version adds 26.8 KiB of scannable heap. The shared list of slabs alone takes 1,024 × 24 bytes, or 24 KiB. The metric covers the whole process, so we can’t assign the remaining 2.8 KiB to a particular allocation from these readings.

## How LynxDB decodes slot ID 467

LynxDB can pack the slab number and the position within it into one 32-bit integer, the **slot ID**. I chose 467 arbitrarily for this example.

The ID only has meaning within one directory. LynxDB splits L1 into 64 partitions called **shards**, each with its own directory and locks. This lets operations on different shards proceed in parallel.

The file version, byte range and kind of data form a block’s key. LynxDB uses the key to select a shard. Within that shard, it uses a hash, a number computed from the key, to find a candidate slot ID. Different keys can produce the same hash, so the cache checks the full key before returning any bytes.

The number 64 appears again for an independent reason. Inside one slab, 4,096 KiB ÷ 64 KiB gives 64 possible starting positions numbered 0 through 63. Six bits can represent exactly 2⁶ = 64 values. The low six bits of the ID store the position. The remaining 26 bits store the slab number within the shard.

For ID 467, dividing by 64 gives 7 with a remainder of 19. That puts the block in slab 7, slot 19. Both numbers start at zero. To go back the other way, multiply the slab number by 64 and add the position.

Here’s the address calculation from the write and read paths. On insertion, `p` is the slab number and `slot` is the position. On lookup, `s` is the selected shard. The example leaves out the lock and key checks.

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

The first line shifts the slab number left by six bits to make room for the position. The `|` operator puts the position in those bits. On lookup, `id >> 6` removes them to recover the slab number. The mask `63` is six ones in binary, so `id & 63` keeps only the position.

One position spans 64 × 1,024 = 65,536 bytes, or 2¹⁶. That’s why the code shifts the position left by 16 to get a byte offset. Slot 19 starts at byte 19 × 65,536 = 1,245,184 within the slab. The slot record supplies `dataLen`, the number of valid bytes to read.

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
<figcaption>Here each square represents 64 KiB. Slot 19 is the twentieth square in the eighth slab of the selected shard. An index block can start here. A 256 KiB data block needs a full frame, so it can start only at a multiple of four.</figcaption>
</figure>

Notice the last `end` in the slice expression. It caps the view at the end of the block. Appending a byte forces Go to allocate a new backing array instead of overwriting the next slot. A caller can still write through the slice, so readers must treat the contents as read-only.

The 32-bit ID is only the location. LynxDB also keeps a record for each position in a slab. The record holds the full key, its hash, the data length and the state the cache needs to decide when it can reuse the slot. The Go type `l1SlotMeta` has a compile-time size check of 64 bytes. All its fields are pointer-free. A page of 64 records takes 64 × 64 = 4,096 bytes, or 4 KiB. The collector can follow a pointer to that page and skip its contents.

That’s a useful place to look during code review. Adding a single `string` field for debugging would give every record a pointer, even if the field were usually empty. A size assertion catches a larger record. It can miss a pointer that replaces an equally sized integer.

## A slice can stay alive and still be wrong

Suppose the cache could discard a block while a query was still decoding it. If the cache filled slot 19 with a different block, the decoder would still hold a perfectly valid Go pointer. It would now read somebody else’s data.

The GC can keep the slab alive. Only the cache knows when it’s safe to discard the block, an operation called **eviction**. A **pin** is a reader’s claim on a slot. As long as the pin count is positive, the cache can’t reuse that space.

Each shard has separate locks for small blocks and large blocks. On a hit, `L1Cache.Get` holds the corresponding read lock while checking the full key and slot state. It increments the pin count **before** dropping the lock. The returned handle `h` gives the caller a slice, `h.Data`, and a way to give up the pin, `h.Release()`.

Here’s the pattern for a reader. If the lookup misses, it returns an error. On a hit, the decoder puts its result in memory the caller owns.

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

Unlocking before pinning would let an eviction slip between the two operations. In the example, `defer` releases the pin when the function returns. The decoder must finish reading by then. If its result contains a slice of `h.Data`, the caller gets an unprotected view.

For a reader that continues after the function returns, copy the bytes it needs or call `h.Retain()` while the original pin is still held. That gives the reader its own handle and pin. It must call `Release` on that handle when it finishes.

## What the 350 KiB result measures

The [original LynxDB test report](https://github.com/lynxbase/lynxdb/pull/443) measured the complete L1 cache on an Apple M5 Pro with 48 GiB of RAM and Go 1.27.5 on macOS/arm64. The two tests in `pkg/objstore/cache/l1_test.go` create blocks in memory and insert them directly into the cache. Neither test needs an S3 connection.

Each test forces two garbage collections, reads `/gc/scan/heap:bytes` and then creates and fills the cache. The last column is the increase from that baseline after further collections, reported in whole KiB. It includes changes across the process.

| Slab bytes | Blocks | Scan increase |
|---|---:|---:|
| 512 MiB | 5,120 | 314 KiB |
| 4 GiB | 47,104 | 350 KiB |

The block counts come from the mix chosen for each test. A slab fits 64 small blocks or 16 large ones.

**512 MiB.** Each of the 64 shards gets one slab for metadata and indexes and one for column data. That’s 64 × 2 × 4 MiB = 512 MiB, spread across 64 × (64 + 16) = 5,120 blocks. The test forces two more collections before reading the metric.

**4 GiB.** Each shard gets ten slabs of index blocks and six of column data. The 64 shards hold 64 × 16 = 1,024 slabs of 4 MiB each. The index accounts for 64 × 10 × 64 = 40,960 blocks and the column data for 64 × 6 × 16 = 6,144. Together that’s 47,104 blocks. The million-block example used much smaller 4 KiB blocks to isolate the cost of the directory.

The larger test starts 32 concurrent readers. Each repeatedly pins an index block, reads one byte and releases the pin. The test forces five collections and samples the heap while the readers are still running. These readers exercise the cache directly, without running a query through the rest of the database.

Why does L1 add 350 KiB when the coordinate experiment added only 26.8 KiB? The experiment keeps a list sized to the exact number of slabs. L1 reserves extra entries in each shard so a busy shard can hold more than its average share. It also keeps pointers to the pages of slot records. The two tests use different block mixes and reader workloads, so the 36 KiB difference between 314 and 350 KiB gives us no reliable cost per slab.

To run the larger test from the LynxDB repository, use an isolated host. The test itself checks for at least 24 GiB of physical memory and skips in short mode or under the race detector. Set `LYNXDB_TEST_4GIB=1` to opt in and use `-count=1` to bypass Go’s test result cache.

```shell
LYNXDB_TEST_4GIB=1 go test ./pkg/objstore/cache -count=1 -v \
  -run '^TestL1GCScanAndSTW4GiBUnder32ConcurrentQueries$'
```

Check the verbose output for `SKIP`. The test fails if the increase in scannable heap exceeds its 2 MiB limit. The reported 350 KiB is one observation and can vary between runs.

## Try it with 256 MiB first

You can repeat the directory experiment with just the Go standard library. Save the program as `scan.go`. Its default 256 MiB payload is small enough to try without allocating the full 4 GiB. It uses 4 MiB slabs, so the payload must be a multiple of 4 MiB and the block size must divide 4,096 KiB evenly.

The program writes one byte every 4,096 **bytes** to touch the allocated memory. This stride stays fixed when you change the block size.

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

The first call to `sample()` warms up the measurement code. The second takes the baseline. The two `KeepAlive` calls keep the slabs and directory reachable through the final collections. Otherwise the compiler could mark the directory dead before we measure it.

Run each layout in a separate process so the first directory can’t affect the second measurement. This example comes from a separate run on macOS/arm64 with Go 1.27.5. The CSV linked above contains the Linux runs.

```console
$ go build -o scan scan.go
$ GOMAXPROCS=2 ./scan -views=true
256,4,true,65536,270010112,1574568
$ GOMAXPROCS=2 ./scan -views=false
256,4,false,65536,270010112,1792
```

The first four columns describe the run. The payload is 256 MiB, each block is 4 KiB, and `true` selects slices while `false` selects coordinates. Dividing 256 × 1,024 KiB by 4 KiB gives 65,536 blocks.

The last two columns give the increase in live and scannable heap, in bytes. Both runs added 270,010,112 live bytes. Subtract the last column to get 1,574,568 − 1,792 = 1,572,776 bytes. The prediction from the headers alone is 65,536 × 24 = 1,572,864 bytes, or 1.5 MiB. The two numbers differ by 88 bytes in this run.

To reproduce the larger rows on a machine with enough free memory, add `-mib 4096 -kib 4` or `-mib 4096 -kib 256` to each invocation of `./scan`. Run each combination three times and take the middle value for each metric.

## When I’d keep the slice headers

If my cache only held 16,384 large blocks, I’d spend 384 KiB on a directory of slices until a profile gave me a reason to do otherwise. LynxDB already needs fixed slots for eviction and pinning. Using their integer IDs in the lookup table keeps a pointer out of every entry.

All 4 GiB of slabs still count toward the live heap and Go’s soft memory limit, set with `GOMEMLIMIT`. If the cache leaves too little room for the rest of the program, the collector can run frequently and reclaim very little. [Go’s GC guide](https://go.dev/doc/gc-guide) explains how heap growth and the memory limit interact.

Before changing a cache, I’d hold its byte budget constant and halve the block size. Watch live heap and scannable heap separately. If the second grows with the entry count, inspect the directory. Then measure GC CPU and query latency under the same workload. Those last two measurements tell you whether the change was worth shipping.
