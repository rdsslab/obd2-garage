<script>
    import { onMount } from 'svelte';
    import { Table, DialogModal, Notifications, ColumnTypes } from '@rdsslab/svelte-components';
    import { garage } from '$lib/state.svelte.js';

    const { id, onback } = $props();
    const notify = new Notifications();

    let vehicle = $state(null);
    let metrics = $state(null);
    let fuel = $state([]);
    let expenses = $state([]);
    let records = $state([]);
    let dtcs = $state([]);
    let reminders = $state([]);
    let loading = $state(true);
    let error = $state('');
    let tab = $state('book');
    let dialog = $state('');

    const fuelForm = $state({ filledAt: '', odometerM: '', volumeMl: '', totalCents: '', currency: 'USD', station: '' });
    const expenseForm = $state({ category: 'repuestos', incurredAt: '', amountCents: '', currency: 'USD', vendor: '' });
    const recordForm = $state({ performedAt: '', odometerM: '', laborCents: '', partsCents: '', totalCents: '', currency: 'USD', vendor: '' });

    const columns = $state({
        filledAt: { label: 'Fecha', decorator: { component: ColumnTypes.DateTime } },
        odometerM: { label: 'Odómetro (m)' },
        volumeMl: { label: 'Volumen (ml)' },
        totalCents: { label: 'Total (cents)' },
        station: { label: 'Estación' },
    });

    const expenseColumns = $state({
        incurredAt: { label: 'Fecha', decorator: { component: ColumnTypes.DateTime } },
        category: { label: 'Categoría' },
        amountCents: { label: 'Importe (cents)' },
        vendor: { label: 'Proveedor' },
    });

    const recordColumns = $state({
        performedAt: { label: 'Fecha', decorator: { component: ColumnTypes.DateTime } },
        odometerM: { label: 'Odómetro (m)' },
        totalCents: { label: 'Total (cents)' },
        vendor: { label: 'Proveedor' },
    });

    const dtcColumns = $state({
        readAt: { label: 'Lectura', decorator: { component: ColumnTypes.DateTime } },
        source: { label: 'Origen' },
        milStatus: { label: 'Check engine' },
        cleared: { label: 'Borrado' },
    });

    const load = async () => {
        loading = true;
        error = '';
        try {
            const [detail, met, fuelData, expenseData, recordData, dtcData, reminderData] = await Promise.all([
                garage.read('/vehicles/get', { id }),
                garage.read('/vehicles/metrics', { id }).catch(() => null),
                garage.list('/fuel-entries/list', { vehicle: id, limit: 50 }, { cacheKey: `fuel:${id}` }),
                garage.list('/expenses/list', { vehicle: id, limit: 50 }, { cacheKey: `expenses:${id}` }),
                garage.list('/maintenance-records/list', { vehicle: id, limit: 50 }, { cacheKey: `records:${id}` }),
                garage.list('/dtc-events/list', { vehicle: id, limit: 50 }, { cacheKey: `dtc:${id}` }),
                garage.list('/reminders/list', { vehicle: id, limit: 50 }, { cacheKey: `reminders:${id}` }),
            ]);
            vehicle = detail?.vehicle ?? null;
            metrics = met;
            fuel = fuelData?.items ?? [];
            expenses = expenseData?.items ?? [];
            records = recordData?.items ?? [];
            dtcs = dtcData?.items ?? [];
            reminders = reminderData?.items ?? [];
        } catch (err) {
            error = err?.message ?? 'No se pudo cargar el vehículo';
        } finally {
            loading = false;
        }
    };

    onMount(load);

    const submit = async (resource, body, entity) => {
        try {
            const result = await garage.mutate(resource, body, { entity });
            dialog = '';
            notify.push(result.queued
                ? { title: 'En cola', message: 'Se enviará al recuperar la conexión', color: 'warning' }
                : { title: 'Guardado', message: entity, color: 'success' });
            await load();
        } catch (err) {
            notify.push({ title: 'Error', message: err?.message ?? 'No se pudo guardar', color: 'danger' });
        }
    };

    const money = (cents) => (Number(cents ?? 0) / 100).toFixed(2);
    const km = (meters) => (Number(meters ?? 0) / 1000).toFixed(1);
</script>

<svelte:head><title>{vehicle?.plate ?? 'Vehículo'} · OBD2 Garage</title></svelte:head>

<div class="garage-card">
    <div class="level is-mobile">
        <div class="level-left">
            <div class="level-item">
                <button class="button is-small" type="button" onclick={onback}>
                    <span class="icon"><i class="fas fa-arrow-left"></i></span><span>Vehículos</span>
                </button>
            </div>
        </div>
    </div>

    {#if error}
        <article class="message is-warning"><div class="message-body">{error}</div></article>
    {:else if loading}
        <progress class="progress is-small is-link" maxlength="100"></progress>
    {:else if vehicle}
        <h1 class="title is-4">{vehicle.plate ?? 'Sin matrícula'} <span class="subtitle is-size-6">{vehicle.make} {vehicle.model}</span></h1>
        <div class="garage-kpis">
            <div class="garage-kpi">
                <div class="value">{km(vehicle.odometerCurrentM)} km</div>
                <div class="label">Odómetro</div>
            </div>
            <div class="garage-kpi">
                <div class="value">{metrics?.fuel?.avgLPer100Km ?? '—'}</div>
                <div class="label">L/100 km</div>
            </div>
            <div class="garage-kpi">
                <div class="value">{metrics?.cost?.total ? money(metrics.cost.total) : '—'}</div>
                <div class="label">Coste total</div>
            </div>
            <div class="garage-kpi">
                <div class="value">{dtcs.length}</div>
                <div class="label">DTC</div>
            </div>
        </div>

        <div class="tabs is-boxed">
            <ul>
                <li class:is-active={tab === 'book'}><button type="button" onclick={() => { tab = 'book'; }}>Libro</button></li>
                <li class:is-active={tab === 'diagnostics'}><button type="button" onclick={() => { tab = 'diagnostics'; }}>Diagnóstico</button></li>
                <li class:is-active={tab === 'reminders'}><button type="button" onclick={() => { tab = 'reminders'; }}>Recordatorios</button></li>
            </ul>
        </div>

        {#if tab === 'book'}
            <div class="buttons">
                <button class="button is-small is-link" type="button" onclick={() => { dialog = 'fuel'; }}>Combustible</button>
                <button class="button is-small" type="button" onclick={() => { dialog = 'expense'; }}>Gasto</button>
                <button class="button is-small" type="button" onclick={() => { dialog = 'record'; }}>Mantenimiento</button>
            </div>
            <p class="subtitle is-7">Combustible</p>
            <div class="table-wrapper">
                <Table RawDataTable={fuel} columns={columns} showNewButton={false} showEditButton={false}
                    showDeleteButton={false} showSelectionButton={false} showExportButton={false} />
            </div>
            <p class="subtitle is-7 mt-4">Gastos</p>
            <div class="table-wrapper">
                <Table RawDataTable={expenses} columns={expenseColumns} showNewButton={false} showEditButton={false}
                    showDeleteButton={false} showSelectionButton={false} showExportButton={false} />
            </div>
            <p class="subtitle is-7 mt-4">Mantenimientos</p>
            <div class="table-wrapper">
                <Table RawDataTable={records} columns={recordColumns} showNewButton={false} showEditButton={false}
                    showDeleteButton={false} showSelectionButton={false} showExportButton={false} />
            </div>
        {:else if tab === 'diagnostics'}
            <div class="table-wrapper">
                <Table RawDataTable={dtcs} columns={dtcColumns} showNewButton={false} showEditButton={false}
                    showDeleteButton={false} showSelectionButton={false} showExportButton={true} fileNameExport="dtc" />
            </div>
        {:else}
            <ul>
                {#each reminders as reminder (reminder.id)}
                    <li>{reminder.kind} · vence {reminder.dueAt ?? '—'} · {reminder.status}</li>
                {:else}
                    <li class="has-text-grey">Sin recordatorios</li>
                {/each}
            </ul>
        {/if}
    {/if}
</div>

{#snippet dialogTitle()}
    <span>
        {dialog === 'fuel' ? 'Registrar combustible' : dialog === 'expense' ? 'Registrar gasto' : 'Registrar mantenimiento'}
    </span>
{/snippet}

{#snippet dialogBody()}
    {#if dialog === 'fuel'}
        <div class="columns is-multiline">
            <div class="column is-half">
                <div class="field"><label class="label">Fecha</label>
                    <div class="control"><input class="input" type="date" bind:value={fuelForm.filledAt} /></div></div>
            </div>
            <div class="column is-half">
                <div class="field"><label class="label">Odómetro (m)</label>
                    <div class="control"><input class="input" type="number" bind:value={fuelForm.odometerM} /></div></div>
            </div>
            <div class="column is-half">
                <div class="field"><label class="label">Volumen (ml)</label>
                    <div class="control"><input class="input" type="number" bind:value={fuelForm.volumeMl} /></div></div>
            </div>
            <div class="column is-half">
                <div class="field"><label class="label">Total (cents)</label>
                    <div class="control"><input class="input" type="number" bind:value={fuelForm.totalCents} /></div></div>
            </div>
            <div class="column is-half">
                <div class="field"><label class="label">Estación</label>
                    <div class="control"><input class="input" bind:value={fuelForm.station} /></div></div>
            </div>
        </div>
    {:else if dialog === 'expense'}
        <div class="columns is-multiline">
            <div class="column is-half">
                <div class="field"><label class="label">Categoría</label>
                    <div class="control">
                        <input class="input" bind:value={expenseForm.category} list="expense-categories" />
                        <datalist id="expense-categories">
                            <option value="repuestos"></option><option value="servicio"></option>
                            <option value="neumáticos"></option><option value="otros"></option>
                        </datalist>
                    </div></div>
            </div>
            <div class="column is-half">
                <div class="field"><label class="label">Fecha</label>
                    <div class="control"><input class="input" type="date" bind:value={expenseForm.incurredAt} /></div></div>
            </div>
            <div class="column is-half">
                <div class="field"><label class="label">Importe (cents)</label>
                    <div class="control"><input class="input" type="number" bind:value={expenseForm.amountCents} /></div></div>
            </div>
            <div class="column is-half">
                <div class="field"><label class="label">Proveedor</label>
                    <div class="control"><input class="input" bind:value={expenseForm.vendor} /></div></div>
            </div>
        </div>
    {:else}
        <div class="columns is-multiline">
            <div class="column is-half">
                <div class="field"><label class="label">Fecha</label>
                    <div class="control"><input class="input" type="date" bind:value={recordForm.performedAt} /></div></div>
            </div>
            <div class="column is-half">
                <div class="field"><label class="label">Odómetro (m)</label>
                    <div class="control"><input class="input" type="number" bind:value={recordForm.odometerM} /></div></div>
            </div>
            <div class="column is-half">
                <div class="field"><label class="label">Mano de obra (cents)</label>
                    <div class="control"><input class="input" type="number" bind:value={recordForm.laborCents} /></div></div>
            </div>
            <div class="column is-half">
                <div class="field"><label class="label">Repuestos (cents)</label>
                    <div class="control"><input class="input" type="number" bind:value={recordForm.partsCents} /></div></div>
            </div>
            <div class="column is-half">
                <div class="field"><label class="label">Total (cents)</label>
                    <div class="control"><input class="input" type="number" bind:value={recordForm.totalCents} /></div></div>
            </div>
            <div class="column is-half">
                <div class="field"><label class="label">Proveedor</label>
                    <div class="control"><input class="input" bind:value={recordForm.vendor} /></div></div>
            </div>
        </div>
    {/if}
{/snippet}

<DialogModal show={dialog !== ''} title={dialogTitle} body={dialogBody}
    oncancel={() => { dialog = ''; }}
    onaccept={() => {
        if (dialog === 'fuel') {
            return submit('/fuel-entries/create', {
                vehicleId: id,
                filledAt: fuelForm.filledAt ? new Date(fuelForm.filledAt).toISOString() : undefined,
                odometerM: fuelForm.odometerM ? Number(fuelForm.odometerM) : undefined,
                volumeMl: fuelForm.volumeMl ? Number(fuelForm.volumeMl) : undefined,
                totalCents: fuelForm.totalCents ? Number(fuelForm.totalCents) : undefined,
                currency: fuelForm.currency,
                station: fuelForm.station || undefined,
            }, 'fuel_entry');
        }
        if (dialog === 'expense') {
            return submit('/expenses/create', {
                vehicleId: id,
                category: expenseForm.category,
                incurredAt: expenseForm.incurredAt ? new Date(expenseForm.incurredAt).toISOString() : undefined,
                amountCents: expenseForm.amountCents ? Number(expenseForm.amountCents) : undefined,
                currency: expenseForm.currency,
                vendor: expenseForm.vendor || undefined,
            }, 'expense');
        }
        return submit('/maintenance-records/create', {
            vehicleId: id,
            performedAt: recordForm.performedAt ? new Date(recordForm.performedAt).toISOString() : undefined,
            odometerM: recordForm.odometerM ? Number(recordForm.odometerM) : undefined,
            laborCents: recordForm.laborCents ? Number(recordForm.laborCents) : undefined,
            partsCents: recordForm.partsCents ? Number(recordForm.partsCents) : undefined,
            totalCents: recordForm.totalCents ? Number(recordForm.totalCents) : undefined,
            currency: recordForm.currency,
            vendor: recordForm.vendor || undefined,
        }, 'maintenance_record');
    }} />
