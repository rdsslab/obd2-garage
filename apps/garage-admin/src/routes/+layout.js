/**
 * La PWA es una SPA: todo se renderiza en el cliente y la navegación es interna
 * (una sola ruta + vistas), así que no hay prerenderizado ni SSR.
 */
export const ssr = false;
export const csr = true;
export const prerender = false;
