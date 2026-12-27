<script>
    import { onMount } from 'svelte';
    import { Table, Notifications, ColumnTypes } from '@rdsslab/svelte-components';
    import { garage } from '$lib/state.svelte.js';

    const notify = new Notifications();

    let org = $state(null);
    let members = $state([]);
    let locations = $state([]);
    let plans = $state([]);
    let subscription = $state(null);
    let notifications = $state([]);
    let loading = $state(true);
    let error = $state('');

    const memberColumns = $state({
        email: { label: 'Correo' },
        role: { label: 'Rol' },
        status: { label: 'Estado' },
    });

    const planColumns = $state({
        code: { label: 'Plan' },
        name: { label: 'Nombre' },
        priceCents: { label: 'Precio (cents)' },
    });

    const notificationColumns = $state({
        createdAt: { label: 'Creada', decorator: { component: ColumnTypes.DateTime } },
        toEmail: { label: 'Destino' },
        template: { label: 'Plantilla' },
        status: { label: 'Estado' },
    });

    const load = async () => {
        loading = true;
        error = '';
        try {
            const [current, memberData, locationData, planData, subscriptionData, notificationData] = await Promise.all([
                garage.read('/orgs/current').catch(() => null),
                garage.list('/members/list', {}, { cacheKey: 'members' }),
                garage.list('/locations/list', {}, { cacheKey: 'locations' }),
                garage.read('/billing/plans').catch(() => ({ plans: [] })),
                garage.read('/billing/subscription').catch(() => null),
                garage.list('/notifications/list', { limit: 20 }, { cacheKey: 'notifications' }),
            ]);
            org = current?.org ?? current?.organization ?? null;
            members = memberData?.items ?? [];
            locations = locationData?.items ?? [];
            plans = planData?.plans ?? [];
            subscription = subscriptionData?.subscription ?? subscriptionData ?? null;
            notifications = notificationData?.items ?? [];
        } catch (err) {
            error = err?.message ?? 'No se pudo cargar la configuración';
        } finally {
            loading = false;
        }
    };

    onMount(load);

    const sync = async () => {
        try {
            const result = await garage.sync();
            notify.push({
                title: 'Sincronización',
                message: result?.skipped ? 'Sin conexión' : `${result?.pushed ?? 0} enviadas, ${result?.pulled ?? 0} recibidas`,
                color: 'info',
            });
            await load();
        } catch (err) {
            notify.push({ title: 'Error', message: err?.message ?? 'No se pudo sincronizar', color: 'danger' });
        }
    };
</script>

<svelte:head><title>Ajustes · OBD2 Garage</title></svelte:head>

<div class="garage-card">
    <h1 class="title is-5">Ajustes</h1>
    {#if error}
        <article class="message is-warning"><div class="message-body">{error}</div></article>
    {/if}

    {#if loading}
        <progress class="progress is-small is-link" maxlength="100"></progress>
    {:else}
        <div class="garage-kpis">
            <div class="garage-kpi">
                <div class="value">{org?.name ?? garage.organization?.name ?? '—'}</div>
                <div class="label">Organización</div>
            </div>
            <div class="garage-kpi">
                <div class="value">{subscription?.planCode ?? org?.planCode ?? '—'}</div>
                <div class="label">Plan</div>
            </div>
            <div class="garage-kpi">
                <div class="value">{members.length}</div>
                <div class="label">Miembros</div>
            </div>
            <div class="garage-kpi">
                <div class="value">{locations.length}</div>
                <div class="label">Sedes</div>
            </div>
        </div>

        <p class="subtitle is-7">Miembros</p>
        <div class="table-wrapper">
            <Table RawDataTable={members} columns={memberColumns} showNewButton={false} showEditButton={false}
                showDeleteButton={false} showSelectionButton={false} showExportButton={false} />
        </div>

        <p class="subtitle is-7 mt-4">Planes disponibles</p>
        <div class="table-wrapper">
            <Table RawDataTable={plans} columns={planColumns} showNewButton={false} showEditButton={false}
                showDeleteButton={false} showSelectionButton={false} showExportButton={false} />
        </div>

        <p class="subtitle is-7 mt-4">Notificaciones</p>
        <div class="table-wrapper">
            <Table RawDataTable={notifications} columns={notificationColumns} showNewButton={false} showEditButton={false}
                showDeleteButton={false} showSelectionButton={false} showExportButton={false} />
        </div>

        <div class="buttons mt-4">
            <button class="button is-small is-link" type="button" onclick={sync}>
                <span class="icon"><i class="fas fa-rotate"></i></span><span>Sincronizar ahora</span>
            </button>
            <button class="button is-small" type="button" onclick={load}>
                <span class="icon"><i class="fas fa-arrows-rotate"></i></span><span>Recargar</span>
            </button>
        </div>

        <p class="mt-3">
            <span class="tag {garage.online ? 'is-success' : 'is-danger'}">
                {garage.online ? 'En línea' : 'Sin conexión'}
            </span>
            <span class="tag is-light ml-2">{garage.pending} en cola</span>
            <span class="tag is-light ml-2">cursor {localStorage.getItem('garage.cursor') ?? 0}</span>
        </p>
    {/if}
</div>
