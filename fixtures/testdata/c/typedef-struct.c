struct Node { int x; struct Node next; };
typedef struct Node { int x; } Node;
typedef struct { int y; } Anon;
typedef struct Node Node;
typedef union Data { int i; float f; } Data;
typedef const struct Node *NodePtr;
struct Node item;
