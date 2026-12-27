<script>
    import { onMount } from 'svelte';
    import { garage } from '$lib/state.svelte.js';
    import Login from '$lib/components/Login.svelte';
    import Shell from '$lib/components/Shell.svelte';

    let bootstrapped = $state(false);

    onMount(async () => {
        if (garage.isAuthenticated) {
            try {
                await garage.loadOrganizations();
            } catch {
                garage.logout();
            }
        }
        bootstrapped = true;
    });
</script>

<svelte:head>
    <title>OBD2 Garage · Taller</title>
</svelte:head>

{#if !bootstrapped}
    <div class="garage-login"><div class="box has-text-centered">Cargando…</div></div>
{:else if !garage.isAuthenticated}
    <Login />
{:else}
    <Shell />
{/if}
