# Documento Técnico – Sistema de Reservas con Arquitectura Híbrida en la Nube

**Materia:** Bases de Datos en la Nube  
**Caso de estudio:** Sistema de reservas (restaurante)  
**Integrantes:** _(completar)_  
**URL de la app:** _(completar)_ · **Repositorio:** _(completar)_

## 1. Diagrama de arquitectura cloud

```mermaid
flowchart LR
    U[Cliente: navegador<br/>HTML + CSS + JS] -->|HTTPS login| A[Supabase Auth]
    U -->|HTTPS REST + token JWT| API[API Node.js / Express<br/>desplegada en Render]
    API -->|valida token + SQL| S[(Supabase<br/>PostgreSQL + RLS)]
    API -->|Firebase Admin SDK| F[(Firebase<br/>Firestore)]
    A -. emite JWT .-> U
```

Flujo: el usuario inicia sesión con Supabase Auth y recibe un JWT. Cada petición a la API lleva ese token; la API lo valida, consulta el rol en PostgreSQL y ejecuta operaciones coordinadas en PostgreSQL y Firestore.
La app (frontend + API) se aloja 100 % en la nube (Render); las bases de datos son Supabase y Firebase.

## 2. Estructura de la base relacional (Supabase / PostgreSQL)

```mermaid
erDiagram
    USUARIOS ||--o{ RESERVAS : realiza
    MESAS ||--o{ RESERVAS : "es reservada en"
    RESERVAS ||--o{ PAGOS : genera
    USUARIOS { uuid id PK
               text nombre "NOT NULL"
               text email "NOT NULL, UNIQUE"
               text rol "cliente | admin" }
    MESAS { bigint id PK
            int numero "NOT NULL, UNIQUE"
            int capacidad "NOT NULL, > 0"
            text zona }
    RESERVAS { bigint id PK
               uuid usuario_id FK
               bigint mesa_id FK
               timestamptz fecha_hora "NOT NULL"
               int personas "NOT NULL"
               text estado }
    PAGOS { bigint id PK
            bigint reserva_id FK
            numeric monto "NOT NULL"
            text metodo
            text estado }
```

Las tablas están normalizadas (3FN): cada dato depende de su llave y no hay datos repetidos entre tablas.
Integridad: PK, FK (`ON DELETE CASCADE` en reservas/pagos, `RESTRICT` en mesas), `NOT NULL`, `UNIQUE` y `CHECK`.

## 3. Esquema de colecciones (Firebase Firestore)

**Colección `perfiles_usuario`** (ID del documento = `usuario_id`)

```json
{
  "usuario_id": "b1c2d3e4-...-uuid",
  "preferencias": {
    "alergias": ["nueces", "mariscos"],
    "mesa_favorita": 3,
    "zona": "terraza"
  },
  "notificaciones": [
    { "tipo": "reserva", "mensaje": "Reserva #12 creada para la mesa 3", "fecha": "2026-12-05T18:30:00Z", "leida": false }
  ],
  "creado_en": "<serverTimestamp>"
}
```

**Colección `resenas`**

```json
{
  "usuario_id": "b1c2d3e4-...-uuid",
  "reserva_id": 12,
  "calificacion": 5,
  "etiquetas": ["rico", "buen servicio"],
  "comentarios": [
    { "texto": "Excelente atención", "fecha": "2026-12-06T20:10:00Z" }
  ],
  "creado_en": "<serverTimestamp>"
}
```

**Llave de correlación:** `usuario_id` (UUID de Supabase Auth = PK de `usuarios` = ID del documento en `perfiles_usuario`) y `reserva_id` (PK de `reservas`, referenciada en `resenas`).

## 4. Justificación técnica: ¿qué va en SQL y qué en NoSQL?

| Dato | Motor | Por qué |
|---|---|---|
| Usuarios, mesas, reservas, pagos | PostgreSQL | Requieren integridad referencial, transacciones y restricciones (no puede existir una reserva sin usuario ni mesa, ni un pago sin reserva). Se consultan con joins. |
| Preferencias del usuario | Firestore | Estructura flexible (cada usuario puede tener atributos distintos) y anidada; no necesita joins. |
| Notificaciones | Firestore | Historial en crecimiento, de alta escritura, guardado como arreglo dentro del documento del usuario; se lee completo en una sola consulta. |
| Reseñas y comentarios | Firestore | Documentos con arreglos anidados (comentarios, etiquetas) de tamaño variable; modelarlos en SQL exigiría varias tablas extra. |

## 5. Seguridad

- **Autenticación:** Supabase Auth (JWT). La API rechaza peticiones sin token válido.
- **Roles:** columna `usuarios.rol` (`cliente` / `admin`). Solo el admin gestiona mesas y confirma reservas; el cliente solo ve y modifica lo suyo.
- **Supabase RLS:** políticas por tabla (dueño o admin) para cualquier acceso directo con la clave anon.
- **Firestore Rules:** `allow read, write: if false` para clientes; solo la API (Admin SDK) accede.
- **Credenciales:** en variables de entorno (`.env` fuera del repositorio); el frontend solo recibe la clave anon pública.

## 6. CRUD híbrido

| Operación | Endpoint | Supabase (SQL) | Firestore (NoSQL) |
|---|---|---|---|
| Crear | `POST /api/registro` · `POST /api/reservas` | `usuarios` / `reservas` + `pagos` | `perfiles_usuario` / notificación |
| Leer | `GET /api/perfil` · `GET /api/reservas` | datos y joins | preferencias, notificaciones, reseñas |
| Actualizar | `PUT /api/perfil` · `PUT /api/reservas/:id` | nombre / reserva | preferencias / notificación |
| Eliminar | `DELETE /api/perfil` · `DELETE /api/reservas/:id` | usuario o reserva (cascada) | perfil y reseñas / notificación |
