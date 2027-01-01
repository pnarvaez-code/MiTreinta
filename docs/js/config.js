/* Dirección del backend.
 * - En el servidor propio (OCI / local) nginx publica la API en /api del mismo dominio.
 * - En GitHub Pages no hay backend: se usa el servidor público.
 * Por eso /frontend y /docs pueden ser idénticos. */
const API_PUBLICA = 'https://treinta.duckdns.org/api';
const API = /\.github\.io$/i.test(location.hostname) ? API_PUBLICA : '/api';
