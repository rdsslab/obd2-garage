/**
 * Paginación reutilizable para las listas de la UI (tanqueos, códigos,
 * registro de eventos).
 *
 * `paginate()` corta la lista sin mutarla y `renderPager()` dibuja los
 * controles en un contenedor: flechas de página, «Página X de Y», el tamaño
 * de página y el resumen «1–20 de 45». Los callbacks `onPage`/`onSize` reciben
 * el número de página o el tamaño nuevo; quien llama guarda el estado y vuelve
 * a renderizar, así que este módulo no guarda nada por su cuenta.
 *
 * Sin DOM: se puede probar con node --test.
 */
import { t } from './i18n.js';

export const PAGE_SIZES = [20, 50, 100];
export const DEFAULT_PAGE_SIZE = 20;

// Los valores interpolados son números y etiquetas del diccionario: no hace
// falta escapar HTML.

/** Recorte de una página. La página siempre cae dentro de rango. */
export function paginate(items = [], page = 1, size = DEFAULT_PAGE_SIZE) {
    const list = Array.isArray(items) ? items : [];
    const perPage = Number.isFinite(size) && size > 0 ? Math.floor(size) : DEFAULT_PAGE_SIZE;
    const pages = Math.max(1, Math.ceil(list.length / perPage));
    const current = Math.min(Math.max(1, Math.floor(page) || 1), pages);
    const start = (current - 1) * perPage;
    return {
        items: list.slice(start, start + perPage),
        total: list.length,
        size: perPage,
        pages,
        page: current,
        from: list.length ? start + 1 : 0,
        to: Math.min(start + perPage, list.length),
    };
}

/**
 * Controles de paginación dentro de `container`. Se ocultan cuando no hay
 * registros o cuando todos caben en una página (`always` los fuerza).
 */
export function renderPager(container, state, { onPage = () => {}, onSize = () => {}, sizes = PAGE_SIZES, always = false } = {}) {
    if (!container) return;
    const { page, pages, total, from, to, size } = state;
    const visible = total > 0 && (always || total > size);
    container.hidden = !visible;
    if (!visible) { container.innerHTML = ''; return; }
    container.classList.add('pager-box');
    container.innerHTML = `
      <div class="pager">
        <span class="pager-info">${t('pager.info', { from, to, total })}</span>
        <span class="spacer"></span>
        <label class="pager-size"><span>${t('pager.size')}</span>
          <select data-pager-size>
            ${sizes.map(s => `<option value="${s}"${s === size ? ' selected' : ''}>${s}</option>`).join('')}
          </select></label>
        <button type="button" class="btn ghost" data-pager-prev${page <= 1 ? ' disabled' : ''}>${t('pager.prev')}</button>
        <span class="pager-page">${t('pager.page', { page, pages })}</span>
        <button type="button" class="btn ghost" data-pager-next${page >= pages ? ' disabled' : ''}>${t('pager.next')}</button>
      </div>`;
    container.querySelector('[data-pager-size]')?.addEventListener('change', (e) => onSize(Number(e.target.value)));
    container.querySelector('[data-pager-prev]')?.addEventListener('click', () => onPage(page - 1));
    container.querySelector('[data-pager-next]')?.addEventListener('click', () => onPage(page + 1));
}