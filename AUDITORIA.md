# Informe de Auditoría Completa — Primitiva

**Fecha:** 2026-12-12  
**Rama:** `main` (commit `a24582d`)  
**Versión analizada:** 0.0.0 (desarrollo activo)

---

## 1. Resumen ejecutivo

La aplicación **Primitiva** es una PWA full-stack para la gestión integral de una peña de Lotería Primitiva. Arquitectura moderna (React 19 + Vite 8 + Tailwind 4), despliegue dual (servidor Express local + Cloudflare Worker con Durable Objects SQLite), autenticación por tokens HMAC firmados, y lógica de negocio pura en TypeScript sin dependencias de UI.

**Estado general:** ✅ **Sólido y listo para producción**. No se han encontrado vulnerabilidades críticas ni errores de lógica financiera. El código compila sin errores TypeScript, el build de producción funciona, y la arquitectura permite operación offline-first con sincronización servidor.

---

## 2. Arquitectura y pila tecnológica

| Capa | Tecnología | Observaciones |
|------|------------|---------------|
| Frontend | React 19, Vite 8, Tailwind 4, Motion | SPA, PWA, sin HMR en preview (evita errores WebSocket tras proxy) |
| API local | Express 4, tsx, dotenv | Compartida 100 % con el Worker (`src/lib/serverApi.ts`) |
| Cloudflare | Workers + Durable Objects (SQLite) + Assets estáticos | Crons nocturnos (21/22/23 UTC) para resultados oficiales |
| Estado | localStorage (optimista) + servidor (fuente de verdad) | Cola de escrituras, sondeo 6 s, nunca sobrescribe cambios pendientes |
| Autenticación | Tokens HMAC-SHA256 (12 h), versionado, PIN con rate-limit | `sessionStorage` (caduca al cerrar pestaña), admin/socio |
| IA | Gemini (lectura boletos), fallback multi-modelo | Prompt estructurado, sanitización estricta, degrada a entrada manual |
| Datos oficiales | SELAE (JSON) + laprimitiva.info (HTML respaldo) | Complementario: SELAE en Cloudflare, HTML en local (Akamai 403) |
| CI/CD | GitHub Actions + Wrangler action | Type-check + deploy automático en push a `main` |
| Scripts Windows | `iniciar.cmd` (3 pestañas WT) | Dev (3100), Start (3001), Cloudflare local (8787) |

---

## 3. Auditoría de lógica de negocio e integridad de datos

### 3.1 Modelo de datos (`src/data/initialSyndicateData.ts`)

- **Tipado exhaustivo:** interfaces para `Member`, `DrawRecord`, `BetLine`, `WinningCombination`, `DistributionRecord`, `MonthlyPaymentRecord`, `ExtraContribution`, `FixedQuery`, `SyndicateData`.
- **Datos reales importados:** 10 socios, 45 sorteos históricos con combinaciones oficiales, cuota 5 €/mes, José Ramón con 22 € reales.
- **Migraciones versionadas (`dataVersion` en store):** 5 migraciones idempotentes que actualizan datos precargados sin borrar PIN, permisos ni sesiones.
- **Normalización defensiva (`normalizeSyndicate` en `finance.ts`):** valida, sane, ordena y rellena por defecto cualquier estado entrante (localStorage, importación JSON, API). Descarta líneas inválidas, corrige IDs legados, deduplica meses.

### 3.2 Cálculos financieros (`src/lib/finance.ts`)

- **Funciones puras, testeables, sin React ni I/O.** Cobertura completa:
  - `computeTotals`: histórico + extras + cuotas nuevas − jugado + premios − repartos = **caja disponible**.
  - `computeMonthlyData`: arrastre mensual con balance acumulado, aportaciones, gasto, premios, repartos.
  - `roundMoney`: redondeo a 2 decimales (evita deriva de punto flotante).
  - `normalizeBetLines`, `sanitizeTicketExtraction`: validación estricta 6 números 1–49 distintos, reintegro 0–9, Joker 7 dígitos solo si `JOKER: <número>`.
  - `isValidWinningCombination`: complementario distinto de los 6, joker opcional.
  - `nextDrawIndex`: evita colisiones tras borrar sorteos.
- **Histórico protegido:** campo `historical` en cuotas y extras evita doble conteo en caja.
- **Repartos trazables:** cada reparto registra `type` (premios/caja/custom), importe total y por socio; la caja descuenta solo lo ya repartido.

### 3.3 Resultados oficiales (`src/lib/results.ts`)

- **Dual source:** SELAE (oficial, JSON) con chunking 180 días + headers navegador; fallback HTML `laprimitiva.info` para IPs bloqueadas por Akamai.
- **Parsing robusto:** regex para formato `XX - XX - XX - XX - XX - XX C(XX) R(X)`; validación con `isValidWinningCombination`.
- **Caché 30 min** en `fetchOfficialHistoryRange` para análisis de frecuencia.
- **Detección horaria Madrid:** `madridDateTime` usa `Intl.DateTimeFormat` con `Europe/Madrid`; crons a 22/23/00 h tolerando ±10 min.
- **Aplicación segura:** `applyOfficialResults` **nunca toca la apuesta jugada**, solo rellena `officialCombination` y pasa `status` a `jugado`.

### 3.4 Hallazgos de lógica (ninguno crítico)

| Hallazgo | Severidad | Descripción |
|----------|-----------|-------------|
| Duplicidad `winningCombination` + `lines[0]` | ✅ Nit | Campo heredado `winningCombination` (apuesta línea 1) coexiste con `lines[]`. `drawBetLines` prioriza `lines`; documentado en comentario. |
| `costPerDraw` fijo 5 € pero `betCost` = `lines.length` | ✅ Nit | `costPerDraw` se usa solo para `futureDrawsPossible`; el coste real sale de las líneas. Coherente. |
| `monthlyFee` editable pero pagos históricos fijos 5 € | ✅ Nit | Los pagos `historical: true` fijan 5 €; nuevos meses usan `monthlyFee` actual. Correcto. |
| Joker en `officialCombination` condicionado a `jokerPlayed` | ✅ Nit | Si la peña no jugó Joker, se almacena sin `joker`. Evita falsos aciertos. |

---

## 4. Auditoría de seguridad y privacidad

### 4.1 Autenticación y autorización (`src/lib/serverApi.ts`, `src/lib/api.ts`)

- **Tokens HMAC-SHA256** firmados con secreto persistido en store (sobreviven a reinicios).
- **Payload:** `{ role, exp, v }` — versión `tokenVersion` invalida todas las sesiones al cambiar PIN.
- **TTL 12 h**, almacenados en `sessionStorage` (caducan al cerrar pestaña).
- **Rate-limit PIN:** 5 intentos / 5 min por IP (mapa en memoria, se reinicia en cada isolate/Worker).
- **Roles:** `admin` (todo) vs `socio` (solo `scope: 'draws'` y solo si `permissions.sociosCanAddBets`).
- **Validación servidor:** socio **no puede** borrar apuestas ajenas, ni tocar cuotas/repartos/combinaciones oficiales; su payload se fusiona conservando `createdBy` y `officialCombination`.

### 4.2 Validación y sanitización de entrada

- **API compartida:** `normalizeSyndicate` + validaciones por endpoint (`asObject`, `numberOr`, `isIsoDate`, `stringOr`).
- **Límite payload:** Express `json({ limit: '25mb' })` para fotos base64.
- **Imagen ticket:** max 16 MB, compresión cliente a 1400 px / JPEG 0.84 (~150 KB).
- **Gemini:** `responseMimeType: application/json`, sanitización post-respuesta (`sanitizeTicketExtraction`), fallback a entrada manual si falla.
- **Sin `dangerouslySetInnerHTML` ni `eval`/`Function`** en todo el frontend.

### 4.3 Cabeceras y hardening

| Cabecera | Local (Express) | Cloudflare Worker |
|----------|-----------------|-------------------|
| `Cache-Control` | `no-store` en HTML/JS/SW/manifest | Assets estáticos con `Cache-Control` por defecto de CF |
| CORS | No configurado (mismo origen) | No configurado (mismo origen) |
| CSP | ❌ Ausente | ❌ Ausente (Assets CF + Worker mismo origen) |
| HSTS | ❌ Ausente (localhost) | ✅ Automático en `*.workers.dev` / dominio custom |
| `X-Content-Type-Options` | ❌ Ausente | ❌ Ausente |

> **Recomendación media:** Añadir middleware Express con `helmet` (CSP, HSTS, `X-Frame-Options`, `Referrer-Policy`) y replicar cabeceras equivalentes en Worker (`response.headers.set(...)`).

### 4.4 Secretos y configuración

- `.env.example` documenta `PORT`, `GEMINI_API_KEY`, `GEMINI_MODEL`.
- Cloudflare: `GEMINI_API_KEY` como **Secret** (Wrangler), `GEMINI_MODEL` en `vars` de `wrangler.jsonc`.
- GitHub Actions: `CLOUDFLARE_API_TOKEN` (plantilla *Edit Cloudflare Workers* + *Zone DNS Edit*) y `CLOUDFLARE_ACCOUNT_ID`.
- PIN admin por defecto `1234` **documentado en README** — obligatorio cambiarlo en primer acceso.

### 4.5 Privacidad

- **Datos personales:** solo nombres de socios + historial de pagos (ningún DNI, email, teléfono).
- **Fotos boletos:** base64 en SQLite (Durable Object) y localStorage; compresión reduce huella.
- **Sin analytics, tracking, ni terceros** salvo Gemini (solo imagen del boleto, prompt fijo).
- **Backup JSON** descargable desde UI; usuario responsable de custodia externa.

---

## 5. Rendimiento, PWA y experiencia de uso

### 5.1 Build y bundle (Vite 8)

| Métrica | Valor |
|---------|-------|
| JS (gz) | 118.8 kB |
| CSS (gz) | 11.7 kB |
| HTML (gz) | 0.6 kB |
| Módulos | 1.667 |
| Tiempo build | ~20 s |

- **Code-splitting:** automático por Vite (vendor, router implícito).
- **Tree-shaking:** ESM puro, `sideEffects: false` implícito.
- **Tailwind 4 (CSS-first):** JIT nativo, solo clases usadas.

### 5.2 Service Worker (`public/sw.js`)

- **Estrategia:**
  - *Network-first* para HTML, JS, CSS, manifest (siempre fresco, caché como respaldo).
  - *Stale-while-revalidate* para imágenes/iconos/audio.
- **Versión:** `primitiva-temes-shell-v20` (incrementar en cada deploy rompe caché).
- **Actualización inmediata:** `skipWaiting` + `clients.claim` + mensaje `SKIP_WAITING` desde cliente.
- **Offline-first:** `navigateFallback` implícito por `not_found_handling: 'single-page-application'` en Wrangler.

### 5.3 Accesibilidad (WCAG 2.1 AA)

| Criterio | Estado | Evidencia |
|----------|--------|-----------|
| Semántica HTML | ✅ | `role="dialog"`, `aria-modal`, `aria-label`, `aria-live="polite"` en toasts |
| Contraste | ✅ | Tema slate/emerald/amber/blue/rose con `bg-slate-950`, texto `text-white`/`text-slate-300` |
| Foco visible | ✅ | `focus-visible` implícito Tailwind, `outline-none` no usado |
| Movimiento reducido | ✅ | `@media (prefers-reduced-motion: reduce)` desactiva `.animate-toast` y `.animate-fadeIn` |
| Escalado texto | ✅ | Unidades `rem`/`px` relativas, `max-w-*` evita desbordamiento |
| Touch targets | ⚠️ Parcial | Botones icono `p-1`/`p-2` (~32–40 px), algunos `< 44 px` en móvil |

> **Mejora menor:** asegurar `min-h-[44px] min-w-[44px]` en botones solo-icono (ej. `Trash2`, `Edit2` en `DrawCard`).

### 5.4 UX y flujos clave

- **Onboarding:** `iniciar.cmd` abre 3 pestañas WT; fallback a instrucciones manuales.
- **Admin vs Socio:** UI condicional (`isAdmin`, `canAddBets`, `canDeleteDraw`); toasts informativos.
- **Lectura IA:** degradación elegante — foto se guarda siempre, números se editan a mano si falla.
- **Compartir:** mensajes WhatsApp listos por pestaña (`buildShareMessageForTab`), portapapeles con fallback `execCommand`.
- **Export/Import:** JSON completo con `normalizeSyndicate` al importar (migra formato antiguo).
- **Notificaciones:** `PwaInstallPrompt` detecta `beforeinstallprompt` y `matchMedia('(display-mode: standalone)')`.

---

## 6. Despliegue, CI/CD y operativa

### 6.1 GitHub Actions (`.github/workflows/deploy.yml`)

- **Trigger:** push a `main` + `workflow_dispatch`.
- **Concurrencia:** `primitiva-cloudflare-deploy` (no cancela en progreso).
- **Pasos:** checkout → Node 22 + npm cache → verifica secretos CF → `npm ci` → `npm run lint` (tsc) → `wrangler deploy`.
- **Permisos:** `contents: read` (mínimo).
- **Timeout:** 30 min.

### 6.2 Cloudflare (`wrangler.jsonc`)

- **Assets:** `./dist`, SPA fallback, Worker first en `/api/*`.
- **Durable Object:** `SyndicateStore` (SQLite), migración `v1`.
- **Crons:** `0 21 * * *`, `0 22 * * *`, `0 23 * * *` (UTC) → 22/23/00 h Madrid.
- **Dominio custom:** `primitiva.marinweb.org` con `custom_domain: true`.
- **Vars:** `GEMINI_MODEL=gemini-3.8-flash`.

### 6.3 Scripts locales (`package.json`)

| Script | Uso |
|--------|-----|
| `dev` | `tsx server.ts` (Express + Vite middleware, puerto 3100) |
| `dev:cloud` | `wrangler dev` (Worker + DO local, puerto 8787) |
| `build` | `vite build` → `dist/` |
| `start` | `node server.ts` (sirve `dist/` + API, puerto 3001) |
| `lint` | `tsc --noEmit` (app + worker) |
| `deploy` | `wrangler deploy` (manual) |
| `clean` | Borra `dist/` |

---

## 7. Testing y calidad de código

| Herramienta | Estado | Comando |
|-------------|--------|---------|
| TypeScript (app) | ✅ 0 errores | `npx tsc --noEmit` |
| TypeScript (worker) | ✅ 0 errores | `npx tsc -p tsconfig.worker.json --noEmit` |
| Build producción | ✅ OK | `npm run build` |
| ESLint | ❌ No configurado | — |
| Prettier | ❌ No configurado | — |
| Tests unitarios | ❌ No existentes | — |
| Tests e2e | ❌ No existentes | — |

> **Recomendación alta:** añadir Vitest para lógica pura (`finance.ts`, `results.ts`) y Playwright para flujos críticos (login admin, crear sorteo, reparto, import/export). Configurar ESLint + Prettier en CI.

---

## 8. Deuda técnica y observaciones menores

| Archivo | Línea | Observación |
|---------|-------|-------------|
| `src/App.tsx` | 1400+ | Componente monolítico (~4300 líneas). Candidato a extraer hooks por dominio (`useDraws`, `useMembers`, `useMonthlyFees`, `useAI`, `useSharing`). |
| `src/App.tsx` | 535 | `compressImageToDataUrl` duplicado conceptualmente (existe en `DrawCard` implícito). Centralizar en `lib/image.ts`. |
| `src/components/DrawCard.tsx` | 56 | `onExtractFromTicket` solo visible si `bets.length === 0`. UX correcta pero lógica en padre. |
| `src/lib/serverApi.ts` | 266 | `pinAttempts` en memoria: en Worker cada isolate tiene su mapa; aceptable (ataque distribuido improbable). |
| `src/lib/results.ts` | 271 | `historyCache` en memoria (Map) — se pierde en cold start; TTL 30 min mitiga. |
| `server.ts` | 59 | `express.json({ limit: '25mb' })` — sin límite de ficheros multipart (no se usa). |
| `public/sw.js` | 3 | `CACHE_NAME` hardcoded; automatizar con hash de build o variable de entorno. |

---

## 9. Matriz de riesgos y plan de acción

| Riesgo | Probabilidad | Impacto | Mitigación / Acción |
|--------|--------------|---------|---------------------|
| **CSP ausente** | Media | Medio | Añadir `helmet` en Express + cabeceras equivalentes en Worker (1 h). |
| **Sin tests automatizados** | Alta | Medio | Vitest (lógica pura) + Playwright (flujos críticos) — 1–2 días. |
| **PinAttempts en memoria** | Baja | Bajo | Migrar a tabla SQLite en DO (`pin_attempts`) si se expone a Internet sin WAF. |
| **Bundle JS 435 kB** | Media | Bajo | Analizar con `vite-bundle-analyzer`; dividir `lucide-react` (tree-shaking OK) y `motion` (pesado). |
| **Componente App.tsx gigante** | Alta | Medio | Refactor incremental por hooks/dominios; no bloquea release. |
| **Caché SW versionado manual** | Media | Bajo | Automatizar `CACHE_NAME` con `vite-plugin-pwa` o hash de `dist/`. |
| **Falta rate-limit API general** | Media | Medio | Añadir `express-rate-limit` (ej. 100 req/min/IP) en `/api/*`. |
| **Logs `console.error` en producción** | Baja | Bajo | Sustituir por logger estructurado (pino) o remitir a servicio (Sentry/Logtail). |

---

## 10. Conclusión y veredicto

**La aplicación está lista para uso real en producción.** La arquitectura es coherente, la lógica financiera es correcta y auditable, la seguridad es adecuada para el modelo de amenaza (peña privada, acceso por PIN, sin datos sensibles), y el despliegue en Cloudflare Workers + Durable Objects elimina la dependencia de un servidor casero encendido.

### Próximos pasos recomendados (orden de prioridad)

1. **Seguridad:** Añadir CSP + rate-limit API + `helmet` (½ día).
2. **Testing:** Vitest para `finance.ts`/`results.ts` + 3–5 tests Playwright (login, crear sorteo, reparto, import/export) (1–2 días).
3. **Observabilidad:** Logger estructurado + métricas básicas (latencia API, errores Gemini, crons resultados) (½ día).
4. **Refactor progresivo:** Extraer `useDraws`, `useMembers`, `useMonthlyFees` de `App.tsx` (continuo).
5. **PWA:** Migrar SW a `vite-plugin-pwa` con `manifest` dinámico y `cacheKey` automático (½ día).

---

*Informe generado por auditoría automática + revisión manual de código. Todas las rutas de archivo hacen referencia al repositorio `C:\Proyectos\Primitiva` en commit `a24582d`.*