<script>
    import { onMount } from 'svelte';
    import { Table, DialogModal, Notifications, ColumnTypes } from '@rdsslab/svelte-components';
    import { garage } from '$lib/state.svelte.js';

    const notify = new Notifications();

    let tab = $state('dtc');
    let dtcs = $state([]);
    let anomalies = $state([]);
    let recordings = $state([]);
    let vehicles = $state([]);
    let loading = $state(true);
    let error = $state('');
    let dialog = $state(false);
    let form = $state({ vehicleId: '', code: '', status: 'confirmed', description: '', milStatus: 'on' });

    const dtcColumns = $state({
        readAt: { label: 'Lectura', decorator: { component: ColumnTypes.DateTime } },
        vehiclePlate: { label: 'Vehículo' },
        source: { label: 'Origen' },
        milStatus: { label: 'Check engine' },
        cleared: { label: 'Borrado' },
    });

    const anomalyColumns = $state({
        detectedAt: { label: 'Detectada', decorator: { component: ColumnTypes.DateTime } },
        vehiclePlate: { label: 'Vehículo' },
        kind: { label: 'Tipo' },
        severity: { label: 'Severidad' },
        status: { label: 'Estado' },
    });

    const recordingColumns = $state({
        startedAt: { label: 'Inicio', decorator: { component: ColumnTypes.DateTime } },
        vehiclePlate: { label: 'Vehículo' },
        chunkCount: { label: 'Bloques' },
        totalSamples: { label: 'Muestras' },
        status: { label: 'Estado' },
    });

    const load = async () => {
        loading = true;
        error = '';
        try {
            const [dtcData, anomalyData, recordingData, vehicleData] = await Promise.all([
                garage.list('/dtc-events/list', { limit: 50 }, { cacheKey: 'dtc:all' }),
                garage.list('/anomalies/list', { limit: 50 }, { cacheKey: 'anomalies:all' }),
                garage.list('/recordings/list', { limit: 50 }, { cacheKey: 'recordings:all' }),
                garage.list('/vehicles/list', { limit: 200 }, { cacheKey: 'vehicles:all' }),
            ]);
            dtcs = dtcData?.items ?? [];
            anomalies = anomalyData?.items ?? [];
            recordings = recordingData?.items ?? [];
            vehicles = vehicleData?.items ?? [];
        } catch (err) {
            error = err?.message ?? 'No se pudo cargar el diagnóstico';
        } finally {
            loading = false;
        }
    };

    onMount(load);

    const submit = async () => {
        try {
            const result = await garage.mutate('/dtc-events/create', {
                vehicleId: form.vehicleId || undefined,
                code: form.code,
                status: form.status,
                description: form.description || undefined,
                milStatus: form.milStatus || undefined,
                readAt: new Date().toISOString(),
            }, { entity: 'dtc_event' });
            dialog = false;
            notify.push(result.queued
                ? { title: 'En cola', message: 'El DTC se enviará al recuperar la conexión', color: 'warning' }
                : { title: 'DTC registrado', message: form.code, color: 'success' });
            await load();
        } catch (err) {
            notify.push({ title: 'Error', message: err?.message ?? 'No se pudo registrar', color: 'danger' });
        }
    };
</script>

<svelte:head><title>Diagnóstico · OBD2 Garage</title></svelte:head>

<div class="garage-card">
    <div class="level is-mobile">
        <div class="level-left">
            <div class="level-item"><p class="subtitle is-6 mb-0">Diagnóstico</p></div>
        </div>
        <div class="level-right">
            <div class="level-item button is-small is-link" onclick={() => { dialog = true; }}>
                <span class="icon"><i class="fas fa-plus"></i></span><span>DTC</span>
            </div>
        </div>
    </div>

    {#if error}
        <article class="message is-warning"><div class="message-body">{error}</div></article>
    {/if}

    <div class="tabs is-boxed">
        <ul>
            <li class:is-active={tab === 'dtc'}><button type="button" onclick={() => { tab = 'dtc'; }}>Códigos DTC</button></li>
            <li class:is-active={tab === 'anomaly'}><button type="button" onclick={() => { tab = 'anomaly'; }}>Anomalías</button></li>
            <li class:is-active={tab === 'recording'}><button type="button" onclick={() => { tab = 'recording'; }}>Grabaciones</button></li>
        </ul>
    </div>

    {#if loading}
        <progress class="progress is-small is-link" maxlength="100"></progress>
    {:else if tab === 'dtc'}
        <div class="table-wrapper">
            <Table RawDataTable={dtcs} columns={dtcColumns} showNewButton={false} showEditButton={false}
                showDeleteButton={false} showSelectionButton={false} showExportButton={true} fileNameExport="dtc" />
        </div>
    {:else if tab === 'anomaly'}
        <div class="table-wrapper">
            <Table RawDataTable={anomalies} columns={anomalyColumns} showNewButton={false} showEditButton={false}
                showDeleteButton={false} showSelectionButton={false} showExportButton={true} fileNameExport="anomalias" />
        </div>
    {:else}
        <div class="table-wrapper">
            <Table RawDataTable={recordings} columns={recordingColumns} showNewButton={false} showEditButton={false}
                showDeleteButton={false} showSelectionButton={false} showExportButton={false} />
        </div>
    {/if}
</div>

{#snippet dtcTitle()}<span>Registrar código DTC</span>{/snippet}

{#snippet dtcBody()}
    <div class="field">
        <label class="label">Vehículo</label>
        <div class="control">
            <div class="select is-fullwidth">
                <select bind:value={form.vehicleId}>
                    <option value="">Selecciona…</option>
                    {#each vehicles as vehicle (vehicle.id)}
                        <option value={vehicle.id}>{vehicle.plate} · {vehicle.make} {vehicle.model}</option>
                    {/each}
                </select>
            </div>
        </div>
    </div>
    <div class="field">
        <label class="label">Código</label>
        <div class="control"><input class="input" bind:value={form.code} placeholder="P0420" /></div>
    </div>
    <div class="field">
        <label class="label">Descripción</label>
        <div class="control"><input class="input" bind:value={form.description} /></div>
    </div>
    <div class="field">
        <label class="label">Check engine</label>
        <div class="control">
            <div class="select is-fullwidth">
                <select bind:value={form.milStatus}>
                    <option value="on">Encendido</option>
                    <option value="off">Apagado</option>
                </select>
            </div>
        </div>
    </div>
{/snippet}

<DialogModal show={dialog} title={dtcTitle} body={dtcBody}
    oncancel={() => { dialog = false; }} onaccept={submit} />
