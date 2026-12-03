# 🍽️ Sistema de Reservas – Arquitectura Híbrida (Supabase + Firestore)

App web (HTML/CSS/JS) + API Node.js/Express conectada a **Supabase PostgreSQL** y **Firebase Firestore**.

```
reservas-hibrido/
├── server.js               ← API REST (conecta ambas bases)
├── package.json
├── .env.example            ← plantilla de credenciales
├── public/                 ← frontend (index.html, style.css, app.js)
├── supabase/schema.sql     ← tablas + RLS + datos de ejemplo
├── firebase/firestore.rules← reglas de seguridad de Firestore
└── docs/DOCUMENTO_TECNICO.md
```

## Paso 1 · Supabase (SQL)
1. Crea una cuenta en https://supabase.com y un **New project**.
2. Ve a **SQL Editor → New query**, pega todo `supabase/schema.sql` y pulsa **Run**.
3. Ve a **Project Settings → API** y copia: **Project URL**, **anon public key** y **service_role key**.
4. Opcional pero recomendado: en **Authentication → Providers → Email** desactiva "Confirm email" (la API ya crea usuarios confirmados).

## Paso 2 · Firebase (NoSQL)
1. Entra a https://console.firebase.google.com → **Agregar proyecto**.
2. **Build → Firestore Database → Crear base de datos** (modo producción, cualquier región).
3. Pestaña **Reglas**: pega `firebase/firestore.rules` y **Publicar**.
4. **Configuración del proyecto (⚙️) → Cuentas de servicio → Generar nueva clave privada**. Se descarga un JSON; de él necesitas `project_id`, `client_email` y `private_key`.

## Paso 3 · Variables de entorno
```bash
cp .env.example .env      # en Windows: copy .env.example .env
```
Edita `.env` con los valores copiados. La `FIREBASE_PRIVATE_KEY` va entre comillas dobles, tal cual aparece en el JSON (con los `\n`).

## Paso 4 · Ejecutar en local
```bash
npm install
npm start
```
Abre http://localhost:3000, regístrate y prueba.

**Volverte administrador:** regístrate y en el SQL Editor de Supabase ejecuta:
```sql
update public.usuarios set rol = 'admin' where email = 'tu@correo.com';
```
Cierra sesión y vuelve a entrar: verás la pestaña "Admin: mesas".

## Paso 5 · Desplegar en la nube (Render, gratis)
1. Sube el proyecto a GitHub (el `.gitignore` ya excluye `.env` y `node_modules`).
   ```bash
   git init && git add . && git commit -m "Proyecto final"
   git branch -M main
   git remote add origin https://github.com/TU_USUARIO/reservas-hibrido.git
   git push -u origin main
   ```
2. En https://render.com → **New → Web Service** → conecta el repositorio.
3. Configura: **Runtime** Node · **Build command** `npm install` · **Start command** `npm start`.
4. En **Environment** agrega las 6 variables del `.env` (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`).
5. Deploy. Render te da la URL pública: esa es tu **URL de la app desplegada**.

> En el plan gratuito Render "duerme" el servicio tras inactividad: abre la URL unos minutos antes de la sustentación.

## Endpoints
| Método | Ruta | Descripción |
|---|---|---|
| POST | `/api/registro` | Crea usuario (Auth + SQL + Firestore) |
| GET / PUT / DELETE | `/api/perfil` | Perfil híbrido |
| GET / POST / PUT / DELETE | `/api/reservas` | Reservas (SQL) + notificaciones/reseñas (Firestore) |
| POST / PUT / DELETE | `/api/resenas` | Reseñas (Firestore) |
| GET / POST / PUT / DELETE | `/api/mesas` | Mesas (escritura solo admin) |

## Checklist de la rúbrica
- [ ] 4 tablas en Supabase con PK, FK y NOT NULL (`schema.sql`)
- [ ] 2 colecciones en Firestore con documentos anidados
- [ ] API REST con `usuario_id` como llave común
- [ ] CRUD que impacta ambas bases (reservas y perfil)
- [ ] RLS + Firestore Rules + autenticación + roles
- [ ] Documento técnico: completa integrantes y enlaces en `docs/DOCUMENTO_TECNICO.md` y expórtalo a PDF/Word
- [ ] Repositorio en GitHub
- [ ] Capturas: **Supabase → Table Editor** (4 tablas con datos) y **Firebase → Firestore Database** (2 colecciones), más el dashboard de Render
- [ ] Sustentación: crear una reserva en la app y mostrar el registro en ambas consolas en vivo

## Guion de demo (sustentación)
1. Muestra la app desplegada y regístrate.
2. Abre Supabase (tabla `usuarios`) y Firestore (`perfiles_usuario`): aparece el mismo `usuario_id`.
3. Crea una reserva → muestra `reservas` y `pagos` en Supabase y la notificación en Firestore.
4. Edita la reserva y el perfil → se actualiza en ambas.
5. Agrega una reseña → documento anidado en `resenas`.
6. Elimina la reserva → desaparece en SQL y se borran sus reseñas en Firestore.
7. Explica seguridad: RLS, reglas de Firestore, roles y variables de entorno.
