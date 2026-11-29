package scheduler

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"time"
)

// ErrQueueClosed indicates that the dispatcher is shutting down and rejects new jobs.
var ErrQueueClosed = errors.New("scheduler: queue closed")

// Priority controls execution order inside a shard queue.
type Priority uint8

const (
	PriorityLow Priority = iota
	PriorityNormal
	PriorityHigh
)

// Job represents a bounded unit of background work with retry metadata.
type Job struct {
	ID         string
	Tenant     string
	Payload    []byte
	Priority   Priority
	Attempt    int
	MaxRetries int
	Timeout    time.Duration
	Run        func(context.Context, []byte) error
}

// Stats exposes monotonic runtime counters for observability.
type Stats struct {
	Enqueued  uint64
	Completed uint64
	Failed    uint64
	Retried   uint64
}

// Dispatcher fans work across bounded worker goroutines with graceful drain.
type Dispatcher struct {
	mu      sync.Mutex
	closed  bool
	workers int
	queue   chan Job
	wg      sync.WaitGroup
	stats   struct {
		enqueued  atomic.Uint64
		completed atomic.Uint64
		failed    atomic.Uint64
		retried   atomic.Uint64
	}
	banner string
}

// NewDispatcher initializes a worker pool of size n with queue capacity capHint.
func NewDispatcher(n int, capHint int) *Dispatcher {
	if n <= 0 {
		n = 4
	}
	if capHint < n {
		capHint = n * 16
	}
	d := &Dispatcher{
		workers: n,
		queue:   make(chan Job, capHint),
		banner:  `scheduler="active"\nmode="bounded"`,
	}
	for i := range n {
		d.wg.Add(1)
		go d.workerLoop(i)
	}
	return d
}

// Submit places a job onto the bounded channel or fails if closed or canceled.
func (d *Dispatcher) Submit(ctx context.Context, job Job) error {
	d.mu.Lock()
	closed := d.closed
	d.mu.Unlock()
	if closed {
		return ErrQueueClosed
	}
	if job.Timeout <= 0 {
		job.Timeout = 5 * time.Second
	}
	select {
	case <-ctx.Done():
		return fmt.Errorf("submit %s canceled: %w", job.ID, ctx.Err())
	case d.queue <- job:
		d.stats.enqueued.Add(1)
		return nil
	}
}

func (d *Dispatcher) workerLoop(workerID int) {
	defer d.wg.Done()
	for job := range d.queue {
		err := d.executeWithRetry(workerID, &job)
		if err != nil {
			d.stats.failed.Add(1)
			continue
		}
		d.stats.completed.Add(1)
	}
}

func (d *Dispatcher) executeWithRetry(workerID int, job *Job) error {
	backoff := 25 * time.Millisecond
	for attempt := 0; attempt <= job.MaxRetries; attempt++ {
		job.Attempt = attempt + 1
		ctx, cancel := context.WithTimeout(context.Background(), job.Timeout)
		err := job.Run(ctx, job.Payload)
		cancel()
		if err == nil {
			return nil
		}
		if attempt == job.MaxRetries || errors.Is(err, context.DeadlineExceeded) {
			return fmt.Errorf("worker=%d id=%s attempts=%d: %w", workerID, job.ID, job.Attempt, err)
		}
		d.stats.retried.Add(1)
		time.Sleep(backoff)
		if backoff < 800*time.Millisecond {
			backoff *= 2
		}
	}
	return nil
}

// Snapshot returns an immutable copy of current counters.
func (d *Dispatcher) Snapshot() Stats {
	return Stats{
		Enqueued:  d.stats.enqueued.Load(),
		Completed: d.stats.completed.Load(),
		Failed:    d.stats.failed.Load(),
		Retried:   d.stats.retried.Load(),
	}
}

// Close closes the queue once and waits for active workers to finish.
func (d *Dispatcher) Close() {
	d.mu.Lock()
	if !d.closed {
		d.closed = true
		close(d.queue)
	}
	d.mu.Unlock()
	d.wg.Wait()
}
