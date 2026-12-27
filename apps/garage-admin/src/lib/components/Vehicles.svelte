<script>
    import { onMount } from 'svelte';
    import { Table, DialogModal, Notifications, ColumnTypes } from '@rdsslab/svelte-components';
    import { garage } from '$lib/state.svelte.js';

    const { onopen } = $props();
    const notify = new Notifications();

    let items = $state([]);
    let total = $state(0);
    let q = $state('');
    let status = $state('active');
    let loading = $state(true);
    let error = $state('');
    let showCreate = $state(false);
    let form = $state({ plate: '', make: '', model: '', year: '', vin: '', color: '', odometerCurrentM: '' });

    const columns = $state({
        plate: { label: 'Matrícula' },
        make: { label: 'Marca' },
        model: { label: 'Modelo' },
        year: { label: 'Año' },
        vin: { label: 'VIN' },
        odometerCurrentM: {
            label: 'Odómetro',
            decorator: { component: ColumnTypes.Auto },
        },
        status: {
            label: 'Estado',
            decorator: {
                component: ColumnTypes.Boolean,
                props: { custom: { ontrue: { label: 'Activo' }, onfalse: { label: 'Archivado' }, editInline: false } },
            },
        },
    });

    const load = async () => {
        loading = true;
        error = '';
        try {
            const data = await garage.list('/vehicles/list', {
                q: q || undefined, status: status || undefined, limit: 50, count: '1',
            }, { cacheKey: `vehicles:${q}:${status}` });
            items = data?.items ?? [];
            total = data?.total ?? items.length;
        } catch (err) {
            error = err?.message ?? 'No se pudo cargar';
        } finally {
            loading = false;
        }
    };

    onMount(load);

    const create = async () => {
        try {
            const body = {
                plate: form.plate || undefined,
                make: form.make || undefined,
                model: form.model || undefined,
                year: form.year ? Number(form.year) : undefined,
                vin: form.vin || undefined,
                color: form.color || undefined,
                odometerCurrentM: form.odometerCurrentM ? Number(form.odometerCurrentM) : undefined,
            };
            const result = await garage.mutate('/vehicles/create', body, { entity: 'vehicle' });
            showCreate = false;
            form = { plate: '', make: '', model: '', year: '', vin: '', color: '', odometerCurrentM: '' };
            notify.push(result.queued
                ? { title: 'En cola', message: 'El vehículo se enviará al recuperar la conexión', color: 'warning' }
                : { title: 'Vehículo creado', message: body.plate ?? '', color: 'success' });
            await load();
        } catch (err) {
            notify.push({ title: 'Error', message: err?.message ?? 'No se pudo crear', color: 'danger' });
        }
    };
</script>

<svelte:head><title>Vehículos · OBD2 Garage</title></svelte:head>

<div class="garage-card">
    <div class="level is-mobile">
        <div class="level-left">
            <div class="level-item">
                <p class="subtitle is-6 mb-0">Vehículos <span class="tag">{total}</span></p>
            </div>
        </div>
        <div class="level-right">
            <div class="level-item button is-link is-small" onclick={() => { showCreate = true; }}>
                <span class="icon"><i class="fas fa-plus"></i></span><span>Nuevo</span>
            </div>
        </div>
    </div>

    <div class="field is-horizontal">
        <div class="field-body">
            <div class="field has-icons-left">
                <div class="control">
                    <input class="input" type="search" placeholder="Matrícula, VIN, marca o modelo"
                        bind:value={q} onkeydown={(event) => { if (event.key === 'Enter') load(); }} />
                </div>
                <span class="icon is-small is-left"><i class="fas fa-magnifying-glass"></i></span>
            </div>
            <div class="select is-small">
                <select bind:value={status} onchange={load}>
                    <option value="active">Activos</option>
                    <option value="archived">Archivados</option>
                    <option value="">Todos</option>
                </select>
            </div>
        </div>
    </div>

    {#if error}
        <article class="message is-warning"><div class="message-body">{error}</div></article>
    {/if}

    {#if loading}
        <progress class="progress is-small is-link" maxlength="100"></progress>
    {:else}
        <div class="table-wrapper">
            <Table
                RawDataTable={items}
                {columns}
                showNewButton={false}
                showEditButton={false}
                showDeleteButton={false}
                showSelectionButton={false}
                showExportButton={true}
                fileNameExport="vehiculos"
                onclickrow={({ row }) => { if (row?.id) onopen(row.id); }}
            />
        </div>
    {/if}
</div>

{#snippet createTitle()}
    <span>Nuevo vehículo</span>
{/snippet}

{#snippet createBody()}
    <div class="columns is-multiline">
        <div class="column is-half">
            <div class="field">
                <label class="label">Matrícula</label>
                <div class="control"><input class="input" bind:value={form.plate} /></div>
            </div>
        </div>
        <div class="column is-half">
            <div class="field">
                <label class="label">VIN</label>
                <div class="control"><input class="input" bind:value={form.vin} /></div>
            </div>
        </div>
        <div class="column is-half">
            <div class="field">
                <label class="label">Marca</label>
                <div class="control"><input class="input" bind:value={form.make} /></div>
            </div>
        </div>
        <div class="column is-half">
            <div class="field">
                <label class="label">Modelo</label>
                <div class="control"><input class="input" bind:value={form.model} /></div>
            </div>
        </div>
        <div class="column is-half">
            <div class="field">
                <label class="label">Año</label>
                <div class="control"><input class="input" type="number" bind:value={form.year} /></div>
            </div>
        </div>
        <div class="column is-half">
            <div class="field">
                <label class="label">Odómetro (m)</label>
                <div class="control"><input class="input" type="number" bind:value={form.odometerCurrentM} /></div>
            </div>
        </div>
    </div>
{/snippet}

<DialogModal show={showCreate} title={createTitle} body={createBody}
    oncancel={() => { showCreate = false; }}
    onaccept={create} />
