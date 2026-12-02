<template><div v-if="ok" @click="fn">{{ msg }}</div></template>
<script setup lang="ts">const msg: string = 'hi'</script>
<style lang="scss">$c: #fff; .a { color: $c; }</style>
