type Number interface{ ~int | ~float64 }

type Metric[T Number] struct {
	Name  string `json:"name,omitempty"`
	Value T      `json:"value"`
	Items []Metric[T]
	Next  *Node[T]
	Embedded
	io.Reader
}

type Alias = Metric[Item]
type Reader interface {
	Read(x Item) Result
}

func run[T Number](ch <-chan Metric[T], tx chan<- Event, m map[Key]Value) {}
func (r *Reader) Read(p []byte, n Count) (int, error) { return 0, nil }

const Limit Count = 3
