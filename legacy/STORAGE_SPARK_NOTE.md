# Nota operativa de archivos y Storage (Plan Spark)

- **Proyecto Firebase:** `gen-lang-client-0478287028`
- **Estado actual:** Operando en **plan Spark** sin Firebase Storage activo en la nube (`FIREBASE_STORAGE_ENABLED` apagado por defecto).
- **Cómo funcionan hoy subidas y descargas:**
  - Documentos y adjuntos (`/api/documentos/upload`, `/api/admin/documentos/upload`, `/api/admin/alertas/:id/estado`, `/api/documentos/ver/:id`) y liquidaciones PDF (`/api/remuneraciones/generar-pdf`, `/api/remuneraciones/descargar-pdf`) operan sobre almacenamiento local controlado en `legacy/uploads/clientes/...` + respaldo `pdfBase64` en liquidaciones, sin requerir bucket nube.
  - Todas las validaciones de [fileSecurity.js](./fileSecurity.js) permanecen activas: *magic bytes*, límite de 10 MB (`HTTP 413`), extensión/MIME permitidos (`HTTP 415`), bloqueo de período `CERRADO` (`HTTP 423`), protección contra *path traversal*, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store` y aislamiento estricto por `clienteId`.
- **Respaldo conservado para activación futura:**
  - [storage.rules](./storage.rules)
  - [verify-storage-rules.js](./verify-storage-rules.js)
  - Contrato canónico de metadatos en Firestore (`storagePath: clientes/{clienteId}/{periodo}/{modulo}/{archivo}`, `clienteId`, `periodo`, `modulo`, `estadoRevision`, `tamanoBytes`, `contenidoHash` SHA-256).
- **Acción pendiente:**
  - El deploy de reglas de Storage (`firebase deploy --only storage:rules`) queda **pendiente** hasta activar plan **Blaze** (habilitando `FIREBASE_STORAGE_ENABLED=true`) o conectar un adaptador alternativo (ej. Google Drive).
