<script>
    import { onMount } from 'svelte';
    import { Notify } from '@rdsslab/svelte-components';
    import '../app.css';
    import { garage } from '$lib/state.svelte.js';

    let { children } = $props();

    let registered = $state(false);

    onMount(() => {
        garage.init();
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`)
                .then(() => { registered = true; })
                .catch(() => { registered = false; });
        }
    });
</script>

<svelte:head>
    <title>OBD2 Garage · Taller</title>
</svelte:head>

<Notify />

{@render children()}

{#if registered}
    <span class="sw-badge" title="Service worker activo: la app funciona sin red">PWA lista</span>
{/if}
