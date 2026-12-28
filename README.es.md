# KeyReply

Alguien comenta **GUIA** en su reel, la envía por mensaje directo o responde a su historia con esa palabra. En segundos recibe su mensaje con su enlace, desde su propia cuenta de Instagram.

Funciona en su cuenta de Cloudflare con la API oficial de Meta. Sin límite de contactos, y nadie más tiene sus mensajes.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/kevinlupera/keyreply)

[Véalo en acción](https://kevinlupera.github.io/keyreply/es/) | [Read in English](README.md)

![Armado de un flow en el panel: una palabra clave, una pregunta con dos botones y una respuesta distinta para cada uno. Luego el mismo flow 30 días después, con cuánta gente tocó cada botón y abrió el enlace](docs/demo-es.gif)

## Qué necesita

| | Costo |
| --- | --- |
| Una cuenta de Instagram de empresa o creador, pública | Gratis |
| Un portfolio comercial de Meta que incluya esa cuenta | Gratis |
| Cloudflare Workers Paid | 5 USD al mes |
| Una cuenta de GitHub, para su copia del código | Gratis |

## Instalación

### Pídaselo a su IA

Abra Claude Code, u otro agente de IA que pueda usar su computadora, y pegue esto:

```text
Instala KeyReply por mí. Lee https://raw.githubusercontent.com/kevinlupera/keyreply/main/INSTALL.md y síguelo paso a paso, en español.
```

La IA hace la parte técnica, crea su app de Meta con el [servidor MCP oficial de Meta](https://developers.facebook.com/documentation/mcp/devtools-mcp) si su agente lo admite, y le avisa cuándo hacer clic. Usted inicia sesión, aprueba y pega dos valores. Nunca pegue contraseñas ni tokens en el chat.

### O hágalo usted, sin terminal

1. **Pulse el botón de arriba.** Elija una contraseña de administrador y una clave de cifrado aleatoria. Guarde ambas.
2. **Abra su nueva dirección** y cree su cuenta con esa contraseña de administrador. También la necesitará si olvida la suya.
3. **Siga la página Setup.** Explica cómo crear su app de Meta, con las direcciones listas para copiar. Usted pega dos valores y KeyReply hace el resto.
4. **Publique la app de Meta**, cree una regla y escriba la palabra clave desde otra cuenta.

En ambos casos, la parte de Meta es la más lenta. Meta exige que toda herramienta de respuestas use una app, y esta es suya. No necesita App Review para su propia cuenta.

## Cambiar lo que responde

La carpeta funciona con cualquier agente de IA que lea `AGENTS.md` y `.agents/skills`, como Claude Code, Codex, Cursor u OpenCode.

Use el panel, o pídaselo a su IA desde la carpeta de KeyReply: "cuando comenten GUIA, envía este enlace".

El panel está en español e inglés: sigue el idioma del navegador y se puede cambiar en Configuración. Las funciones, los límites y los detalles técnicos están en el [README en inglés](README.md).

<img src="docs/activity-es.webp" width="300" alt="La página de Actividad en un teléfono: respuestas enviadas por día durante 30 días y respuestas por regla">

La animación y la captura muestran datos de ejemplo.

## Cómo funciona

```mermaid
flowchart TD
    A["Alguien comenta GUIA"] --> B{"¿Coincide con una regla?"}
    B -- "No" --> C["No se envía ni se guarda nada"]
    B -- "Sí" --> D["La respuesta se guarda y espera su turno"]
    D --> E["KeyReply envía el mensaje privado"]
    E --> F{"¿Qué dice Instagram?"}
    F -- "Entregado" --> G["Sale la respuesta pública, si la escribió"]
    F -- "Más despacio" --> D
    F -- "Sin respuesta clara" --> H["No se envía otra vez: puede haber llegado"]
```

Todo lo del diagrama funciona en su propia cuenta de Cloudflare: un Worker, una base de datos y una cola.

## Privacidad

Su base de datos guarda:

- Sus reglas.
- 30 días de actividad: quién recibió una respuesta, cuándo y el resultado.
- Contactos: el ID y el usuario de Instagram de cada persona que escribió una palabra clave, la primera y la última vez, y las etiquetas que usted agregue. Un contacto se elimina 12 meses después de la última vez que escribió una palabra clave o tocó un botón, o cuando usted lo borra. Al borrarlo, su nombre también desaparece de la actividad.

Nunca guarda lo que la gente escribe. La clave secreta de la app y el token se guardan cifrados.

El CSV que descargue es una copia en su computadora: KeyReply no puede borrarla. Si alguien pide eliminar sus datos, quítelo también de sus copias.
