<script>
    import { onMount } from 'svelte';
    import { Table, Notifications, ColumnTypes } from '@rdsslab/svelte-components';
    import { garage } from '$lib/state.svelte.js';

    const notify = new Notifications();

    let tab = $state('fuel');
    let fuel = $state([]);
    let expenses = $state([]);
    let plans = $state([]);
    let records = $state([]);
    let vehicles = $state([]);
    let loading = $state(true);
    let error = $state('');

    const fuelColumns = $state({
        filledAt: { label: 'Fecha', decorator: { component: ColumnTypes.DateTime } },
        vehiclePlate: { label: 'Vehículo' },
        odometerM: { label: 'Odómetro (m)' },
        volumeMl: { label: 'Volumen (ml)' },
        totalCents: { label: 'Total (cents)' },
    });

    const expenseColumns = $state({
        incurredAt: { label: 'Fecha', decorator: { component: ColumnTypes.DateTime } },
        vehiclePlate: { label: 'Vehículo' },
        category: { label: 'Categoría' },
        amountCents: { label: 'Importe (cents)' },
    });

    const planColumns = $state({
        vehiclePlate: { label: 'Vehículo' },
        intervalKm: { label: 'Cada km' },
        intervalMonths: { label: 'Cada meses' },
        nextDueM: { label: 'Próximo (m)' },
        nextDueAt: { label: 'Próximo (fecha)', decorator: { component: ColumnTypes.DateTime } },
        active: {
            label: 'Activo',
            decorator: {
                component: ColumnTypes.Boolean,
                props: { custom: { ontrue: { label: 'Sí' }, onfalse: { label: 'No' }, editInline: false } },
            },
        },
    });

    const recordColumns = $state({
        performedAt: { label: 'Fecha', decorator: { component: ColumnTypes.DateTime } },
        vehiclePlate: { label: 'Vehículo' },
        odometerM: { label: 'Odómetro (m)' },
        totalCents: { label: 'Total (cents)' },
    });

    const load = async () => {
        loading = true;
        error = '';
        try {
            const [fuelData, expenseData, planData, recordData, vehicleData] = await Promise.all([
                garage.list('/fuel-entries/list', { limit: 50, count: '1' }, { cacheKey: 'fuel:all' }),
                garage.list('/expenses/list', { limit: 50, count: '1' }, { cacheKey: 'expenses:all' }),
                garage.list('/maintenance-plans/list', { limit: 50 }, { cacheKey: 'plans:all' }),
                garage.list('/maintenance-records/list', { limit: 50 }, { cacheKey: 'records:all' }),
                garage.list('/vehicles/list', { limit: 200 }, { cacheKey: 'vehicles:all' }),
            ]);
            fuel = fuelData?.items ?? [];
            expenses = expenseData?.items ?? [];
            plans = planData?.items ?? [];
            records = recordData?.items ?? [];
            vehicles = vehicleData?.items ?? [];
        } catch (err) {
            error = err?.message ?? 'No se pudo cargar el libro';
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

<svelte:head><title>Libro · OBD2 Garage</title></svelte:head>

<div class="garage-card">
    <div class="level is-mobile">
        <div class="level-left">
            <div class="level-item"><p class="subtitle is-6 mb-0">Libro del taller</p></div>
        </div>
        <div class="level-right">
            <div class="level-item button is-small is-link" onclick={sync}>
                <span class="icon"><i class="fas fa-rotate"></i></span><span>Sincronizar</span>
            </div>
        </div>
    </div>

    {#if error}
        <article class="message is-warning"><div class="message-body">{error}</div></article>
    {/if}

    <div class="tabs is-boxed">
        <ul>
            <li class:is-active={tab === 'fuel'}><button type="button" onclick={() => { tab = 'fuel'; }}>Combustible</button></li>
            <li class:is-active={tab === 'expense'}><button type="button" onclick={() => { tab = 'expense'; }}>Gastos</button></li>
            <li class:is-active={tab === 'plan'}><button type="button" onclick={() => { tab = 'plan'; }}>Planes</button></li>
            <li class:is-active={tab === 'record'}><button type="button" onclick={() => { tab = 'record'; }}>Registros</button></li>
        </ul>
    </div>

    {#if loading}
        <progress class="progress is-small is-link" maxlength="100"></progress>
    {:else if tab === 'fuel'}
        <div class="table-wrapper">
            <Table RawDataTable={fuel} columns={fuelColumns} showNewButton={false} showEditButton={false}
                showDeleteButton={false} showSelectionButton={false} showExportButton={true} fileNameExport="combustible" />
        </div>
    {:else if tab === 'expense'}
        <div class="table-wrapper">
            <Table RawDataTable={expenses} columns={expenseColumns} showNewButton={false} showEditButton={false}
                showDeleteButton={false} showSelectionButton={false} showExportButton={true} fileNameExport="gastos" />
        </div>
    {:else if tab === 'plan'}
        <div class="table-wrapper">
            <Table RawDataTable={plans} columns={planColumns} showNewButton={false} showEditButton={false}
                showDeleteButton={false} showSelectionButton={false} showExportButton={false} />
        </div>
    {:else}
        <div class="table-wrapper">
            <Table RawDataTable={records} columns={recordColumns} showNewButton={false} showEditButton={false}
                showDeleteButton={false} showSelectionButton={false} showExportButton={true} fileNameExport="mantenimientos" />
        </div>
    {/if}

    <p class="mt-3">
        <span class="tag is-info">{vehicles.length} vehículos</span>
        <span class="tag is-light ml-2">{fuel.length} cargas</span>
        <span class="tag is-light ml-2">{expenses.length} gastos</span>
        <span class="tag is-light ml-2">{plans.length} planes</span>
    </p>
</div>
