{{-- Laravel Blade layout & component sample --}}
@extends('layouts.app')

@section('title', $pageTitle ?? 'Dashboard')

@props(['items' => [], 'active' => true])

@push('scripts')
  @vite(['resources/js/app.js'])
@endpush

@section('content')
  @php
    $total = count($items);
    $status = $active ? 'open' : 'closed';
  @endphp

  @php($label = strtoupper($status))

  <section class="panel {{ $status }}" x-data="{ open: false }" wire:poll.5s>
    <h1>{{ $pageTitle }} ({{ $total }})</h1>
    <div class="summary">{!! $summaryHtml !!}</div>

    @auth
      <p>Welcome, {{ auth()->user()->name }}! Contact admin@example.com for help.</p>
    @else
      <p>Please sign in.</p>
    @endauth

    <form method="POST" action="{{ route('items.store') }}">
      @csrf
      @method('PUT')
      <input
        type="checkbox"
        name="active"
        @checked($active)
        @disabled($total === 0)
        :value="$label"
        wire:model.live="query"
      />
      @error('title')
        <span class="error">{{ $message }}</span>
      @enderror
    </form>

    @forelse ($items as $item)
      <article @class(['card', 'featured' => $item->featured])>
        <x-badge :type="$item->type" x-show="open">
          {{ $item->name }}
        </x-badge>
      </article>
    @empty
      <p>No items available.</p>
    @endforelse

    @switch($status)
      @case('open')
        <span>Active</span>
        @break
      @default
        <span>Inactive</span>
    @endswitch

    @verbatim
      <div class="vue-raw">{{ rawMustache }}</div>
    @endverbatim

    <p>Escaped mustache: @{{ notPhp }}</p>
  </section>
@endsection
