---
'edge-volar': minor
---

A template typed by a plug-in (a Livewire component) can declare what `render()` passes with `{{-- @ts export interface Props {...} --}}`: it sees the plug-in state and its Props together. A Props key that repeats a state name is an error on `Props`, since that state is in the template already.
