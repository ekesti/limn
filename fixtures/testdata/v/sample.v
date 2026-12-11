module demo

import os

// Single-line comment
/* Nested /* block */ comment */

type UserId = u64

@[heap]
pub struct User {
pub:
	id   UserId
	name string
mut:
	active bool
}

pub enum Role {
	guest
	admin
}

pub interface Named {
	name string
}

const max_users = 100

pub fn (u &User) greet() !string {
	raw := r'C:\temp\n'
	cstr := c'hello\n'
	if !u.active {
		return error('inactive user $u.name')
	}
	return 'Hello, ${u.name}! (${raw}, ${cstr})'
}

fn main() {
	mut u := User{
		id: 1
		name: 'Ada'
		active: true
	}
	defer {
		println('done at ${@LINE}')
	}
	match u.active {
		true { println(u.greet() or { 'fallback' }) }
		false { println(none) }
	}
}
