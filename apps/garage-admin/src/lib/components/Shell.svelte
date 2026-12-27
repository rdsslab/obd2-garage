<script>
    import { garage } from '$lib/state.svelte.js';
    import Vehicles from './Vehicles.svelte';
    import VehicleDetail from './VehicleDetail.svelte';
    import Book from './Book.svelte';
    import Diagnostics from './Diagnostics.svelte';
    import Settings from './Settings.svelte';

    const VIEWS = [
        { id: 'vehicles', label: 'Vehículos', icon: 'fa-car' },
        { id: 'book', label: 'Libro', icon: 'fa-book' },
        { id: 'diagnostics', label: 'Diagnóstico', icon: 'fa-stethoscope' },
        { id: 'settings', label: 'Ajustes', icon: 'fa-gear' },
    ];

    const openVehicle = (id) => {
        garage.selectedVehicleId = id;
        garage.view = 'vehicle';
    };

    const go = (id) => {
        garage.selectedVehicleId = null;
        garage.view = id;
    };
</script>

<div class="garage-app">
    <header class="garage-topbar">
        <span class="title"><i class="fas fa-wrench"></i> OBD2 Garage</span>
        <span class="spacer"></span>
        {#if garage.organizations.length > 1}
            <div class="select is-small">
                <select onchange={(event) => garage.selectOrganization(event.currentTarget.value)}>
                    {#each garage.organizations as org (org.id)}
                        <option value={org.id} selected={org.id === garage.orgId}>{org.name}</option>
                    {/each}
                </select>
            </div>
        {:else if garage.organization}
            <span class="tag is-light">{garage.organization.name}</span>
        {/if}
        <span class="garage-offline-dot" class:is-offline={!garage.online}
            title={garage.online ? 'En línea' : 'Sin conexión'}></span>
        {#if garage.pending > 0}
            <button class="garage-badge-queue" type="button" onclick={() => garage.sync()}
                title="Operaciones en cola; pulsa para sincronizar">
                {garage.pending} en cola
            </button>
        {/if}
        <button class="button is-small is-light" type="button" onclick={() => garage.logout()}
            title="Cerrar sesión">
            <span class="icon"><i class="fas fa-right-from-bracket"></i></span>
        </button>
    </header>

    <nav class="garage-nav">
        {#each VIEWS as item (item.id)}
            <button type="button"
                class:is-active={garage.view === item.id || (item.id === 'vehicles' && garage.view === 'vehicle')}
                onclick={() => go(item.id)}>
                <span class="icon"><i class="fas {item.icon}"></i></span>
                <span>{item.label}</span>
            </button>
        {/each}
    </nav>

    <main class="garage-main">
        {#if garage.view === 'vehicles'}
            <Vehicles onopen={openVehicle} />
        {:else if garage.view === 'vehicle'}
            <VehicleDetail id={garage.selectedVehicleId} onback={() => go('vehicles')} />
        {:else if garage.view === 'book'}
            <Book />
        {:else if garage.view === 'diagnostics'}
            <Diagnostics />
        {:else}
            <Settings />
        {/if}
    </main>
</div>
