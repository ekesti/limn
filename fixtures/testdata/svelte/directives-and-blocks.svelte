<script lang="ts">
  let query = "";
  const submit = () => console.log(query);
</script>

<form on:submit|preventDefault={submit}>
  <input type="search" bind:value={query} class:active={query.length > 0} />
  {#if query}
    <p>Searching: {query}</p>
  {:else}
    <p>Idle</p>
  {/if}
</form>
