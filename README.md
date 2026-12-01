# 🚀 HubCRM — carpeta lista para GitHub Pages

Esta carpeta contiene la **versión estática** del CRM: se publica en GitHub Pages y funciona en cualquier navegador, sin servidor ni Python, con URL HTTPS gratis.

## 📁 Contenido

| Archivo | Para qué |
|---|---|
| `index.html` | **El CRM completo** (login, roles, usuarios, Mi trabajo, notificaciones, pipeline). GitHub Pages lo abre automáticamente. |
| `optimizador/` | Optimizador RECSA integrado, con ingreso manual y por plantilla. Se abre desde el botón del login. |
| `favicon.svg` | Ícono de la pestaña |
| `404.html` | Redirige al CRM si alguien entra a una ruta inexistente |
| `robots.txt` | Evita que Google indexe tu CRM |
| `.nojekyll` | Evita que GitHub procese los archivos con Jekyll (puede romper cosas) |

---

## ✅ Publicarlo en 5 minutos (sin instalar nada)

### Paso 1 — Crear el repositorio
1. Entra a **https://github.com** e inicia sesión (crea cuenta gratis si no tienes).
2. Arriba a la derecha: **+ → New repository**
3. Nombre: `hubcrm` (o el que quieras)
4. Visibilidad: **Public** ⚠️ (con repositorio privado GitHub Pages requiere plan pago)
5. **NO** marques "Add a README file"
6. **Create repository**

### Paso 2 — Subir los archivos
En el repo vacío, verás un enlace **"uploading an existing file"**:
1. Clic en **uploading an existing file**
2. **Arrastra todo el contenido de esta carpeta**, incluyendo los archivos de HubCRM y la subcarpeta completa `optimizador/`.
   > ⚠️ Incluye la carpeta `optimizador/` completa y no olvides `.nojekyll` — si tu sistema lo oculta, actívalo con `Ctrl+H` (Windows) o `Cmd+Shift+.` (Mac).
3. Abajo, clic en **Commit changes**

### Paso 3 — Activarlo
1. En el repo: pestaña **Settings** (⚙️ arriba a la derecha)
2. Menú izquierdo: **Pages**
3. En *Build and deployment* → **Source**: `Deploy from a branch`
4. **Branch**: `main` · carpeta: `/ (root)` → **Save**
5. Espera **1–2 minutos** y recarga la página

Aparecerá tu URL:

```
https://TUUSUARIO.github.io/hubcrm/
```

### Paso 4 — Entrar
Abre esa URL e inicia sesión:

| Rol | Email | Contraseña |
|---|---|---|
| Admin | `admin@hubcrm.cl` | `admin123` |
| Gerencia | `gerente@hubcrm.cl` | `gerente123` |
| Empleado | `carlos@hubcrm.cl` | `empleado123` |
| Empleado | `ana@hubcrm.cl` | `empleado123` |
| Empleado | `maria@hubcrm.cl` | `empleado123` |

---

## 🔄 Cómo actualizar el CRM después

1. En el repo, abre `index.html`
2. Clic en el lápiz ✏️ → **borra todo** → pega el nuevo contenido → **Commit changes**
3. Espera ~1 minuto y recarga (usa `Ctrl+Shift+R` para forzar la recarga)

O sube el archivo nuevo con **Add file → Upload files** (sobrescribe).

---

## ⚠️ Lo más importante que debes saber

**GitHub Pages solo sirve archivos estáticos: no puede ejecutar Python ni compartir una base de datos.**

Eso significa que en esta versión:

| ✅ Sí funciona | ❌ No funciona |
|---|---|
| Login con usuarios y roles | Compartir datos entre personas |
| Mi trabajo, tareas, responsables | Que Carlos vea lo que hizo Ana |
| Pipeline, contactos, empresas, reportes | Notificaciones entre usuarios |
| Todo se guarda en el navegador | Datos si borras el caché del navegador |

**Cada visitante que entra recibe su propia copia local con los datos demo.** Es perfecto para:
- Mostrar el CRM a clientes o jefaturas con un enlace bonito
- Usarlo tú solo en varios dispositivos con respaldo JSON
- Probarlo sin instalar nada

**Para trabajar en equipo con datos compartidos** necesitas la versión con servidor → ver `GUIA-ALOJAMIENTO-GRATIS-v2.md` (recomendado: **PythonAnywhere**, gratis, mantiene la base SQLite).

### Aviso de privacidad
Al ser un repo público, **cualquiera con el enlace puede abrir el CRM** y ver los datos demo. No cargues información real de clientes en esta versión. Para uso interno real, usa la versión con servidor y cambia las contraseñas.

---

## 🌐 Dominio propio (opcional)

1. Settings → Pages → **Custom domain**
2. Escribe tu dominio (ej. `crm.miempresa.cl`) → Save
3. En tu proveedor DNS crea un registro `CNAME` apuntando a `TUUSUARIO.github.io`
4. Marca **Enforce HTTPS** (espera unos minutos a que emita el certificado)

> Con dominio propio, GitHub crea automáticamente un archivo `CNAME` en el repo. No lo borres.

---

## 🆘 Problemas frecuentes

| Síntoma | Solución |
|---|---|
| "404 There isn't a GitHub Pages site here" | Falta activar Pages en Settings, o esperar 2 min |
| La página carga pero en blanco | Verifica que subiste `index.html` en la **raíz** del repo, no dentro de una carpeta |
| "Nombre del repo" en la URL no funciona | La URL debe ser `https://usuario.github.io/repo/` — con barra final |
| Cambios que no aparecen | `Ctrl+Shift+R`, o revisa la pestaña **Actions** del repo |
| Se ven estilos raros | Falta `.nojekyll`: créalo con **Add file → Create new file** y nómbralo `.nojekyll` (vacío) |

---

## 🧩 Alternativas más rápidas que GitHub Pages

| Plataforma | Ventaja | Cómo |
|---|---|---|
| **Netlify Drop** | 30 segundos, sin cuenta al inicio | Arrastra esta carpeta a https://app.netlify.com/drop |
| **Cloudflare Pages** | Muy rápido, sin límite de ancho de banda | Sube la carpeta o conecta el repo |
| **Vercel** | Deploy automático desde GitHub | Importa el repo |

Las tres sirven esta misma carpeta sin cambios.
