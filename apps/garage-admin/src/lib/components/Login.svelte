<script>
    import { Notifications } from '@rdsslab/svelte-components';
    import { garage } from '$lib/state.svelte.js';

    const notify = new Notifications();

    let mode = $state('login');
    let email = $state('');
    let password = $state('');
    let orgName = $state('');
    let name = $state('');
    let busy = $state(false);
    let error = $state('');

    const submit = async (event) => {
        event.preventDefault();
        busy = true;
        error = '';
        try {
            if (mode === 'login') {
                await garage.login(email, password);
                notify.push({ title: 'Sesión iniciada', message: email, color: 'success' });
            } else {
                await garage.register({ email, password, orgName, name: name || null });
                notify.push({ title: 'Taller creado', message: orgName, color: 'success' });
            }
        } catch (err) {
            error = err?.message ?? 'No se pudo completar la operación';
            notify.push({ title: 'Error', message: error, color: 'danger', timeout: 8000 });
        } finally {
            busy = false;
        }
    };
</script>

<div class="garage-login">
    <form class="box" onsubmit={(event) => { event.preventDefault(); submit(event); }}>
        <h1 class="title is-4">OBD2 Garage · Taller</h1>
        <p class="subtitle is-7 has-text-grey">
            Gestión de vehículos, combustible, mantenimiento y diagnóstico.
        </p>

        <div class="field">
            <label class="label" for="email">Correo</label>
            <div class="control has-icons-left">
                <input id="email" class="input" type="email" bind:value={email} required autocomplete="username" />
                <span class="icon is-small is-left"><i class="fas fa-envelope"></i></span>
            </div>
        </div>

        <div class="field">
            <label class="label" for="password">Contraseña</label>
            <div class="control has-icons-left">
                <input id="password" class="input" type="password" bind:value={password} required
                    autocomplete={mode === 'login' ? 'current-password' : 'new-password'} minlength="8" />
                <span class="icon is-small is-left"><i class="fas fa-lock"></i></span>
            </div>
        </div>

        {#if mode === 'register'}
            <div class="field">
                <label class="label" for="org">Nombre del taller</label>
                <div class="control">
                    <input id="org" class="input" type="text" bind:value={orgName} required />
                </div>
            </div>
            <div class="field">
                <label class="label" for="name">Tu nombre</label>
                <div class="control">
                    <input id="name" class="input" type="text" bind:value={name} />
                </div>
            </div>
        {/if}

        {#if error}
            <article class="message is-danger">
                <div class="message-body">{error}</div>
            </article>
        {/if}

        <div class="field is-grouped mt-4">
            <div class="control">
                <button class="button is-link" type="submit" disabled={busy}>
                    {busy ? 'Un momento…' : mode === 'login' ? 'Entrar' : 'Crear taller'}
                </button>
            </div>
            <div class="control">
                <button class="button is-text" type="button" onclick={() => { mode = mode === 'login' ? 'register' : 'login'; error = ''; }}>
                    {mode === 'login' ? 'Registrarme' : 'Ya tengo cuenta'}
                </button>
            </div>
        </div>
    </form>
</div>
