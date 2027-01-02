# PampaOS

Un sistema operativo propio sobre un procesador propio, corriendo en el navegador.

Nada de esto usa Linux, x86 ni librerías de terceros. El procesador (P32) está definido y emulado en este repositorio, el ensamblador también, y el kernel está escrito en ese ensamblador. La página ensambla el kernel al cargar y lo arranca.

## Probarlo

Hace falta Node 20 o más nuevo. No hay dependencias que instalar.

```
npm start        # abre http://localhost:8321
npm test         # corre las pruebas
```

En la terminal de PampaOS: `ayuda`, `ps`, `mem`, `tics`, `hola`, `primos`, `bg contar`, `crash`, `matar 2`. Ctrl+C corta el programa en primer plano.

Archivos: `ls`, `escribir nota hola mundo`, `cat nota`, `cp nota copia`, `rm nota`, `df`. Con carpetas: `mkdir docs`, `cd docs`, `rm -r docs`. Lo que guardes sigue ahí al recargar la página: el disco se guarda en tu navegador.

Programas escritos en Pampa, el lenguaje propio: `fib`, `wc nota`, `adivina`. Debajo de la terminal hay un cuadro para escribir un programa, compilarlo y ejecutarlo.

Base de datos: `bd crear gente nombre edad`, `bd agregar gente Ana 31`, `bd ver gente donde edad \> 30` (la barra invertida es para que el shell no tome el `>` por una redirección). Con `bd` solo se entra a escribir órdenes hasta `salir`, y ahí el `>` va sin nada.

El shell: `hola > saludo` guarda en un archivo lo que escribe un programa y `wc < saludo` se lo da a leer; `hola >> saludo` lo agrega al final; `d=saludo` guarda una variable y `cat $d` la usa; `correr ARCHIVO` ejecuta los renglones de un archivo.

Red: en la página corre una segunda máquina con un servidor web. `navegador 2/` la visita; adentro, un número sigue un enlace, `atras` vuelve y `salir` termina. Para servir desde la tuya: `bg servidor` y `navegador 1/`.

Cifrado: `cifra cerrar mate nota nota.cif` cifra un archivo con la clave `mate` y `cifra abrir mate nota.cif nota2` lo recupera. `resumen nota` muestra su resumen (hash).

Cadena de bloques: `cadena agregar Ana le paso 5 a Luis`, `cadena ver`, `cadena revisar`. `cadena traer 2` baja la cadena de la otra máquina y la adopta si es más larga.

Ventanas: `bg contador` y `bg reloj` abren cada uno una ventana; se arrastran por el título, un clic las trae al frente y la x las cierra.

Pantalla gráfica: `dibujo` enciende la pantalla de 320 por 200 y deja pintar con el ratón (botón derecho para salir).

Juegos: `tero` es un juego hecho con el motor de PampaOS. Flechas o WASD mueven, espacio vuela, Esc sale. `tero dificil` empieza con seis zorros.

Como es un sitio estático, se puede publicar tal cual en cualquier hosting (GitHub Pages, Hostinger, etc.).

## Qué hay hoy

| Pieza | Estado | Dónde | Notas |
|---|---|---|---|
| Emulador de CPU | Hecho | `src/cpu.js`, `src/isa.js` | 32 bits, 16 registros, 42 instrucciones, modo kernel y usuario, interrupciones, protección de memoria por base y límite |
| Ensamblador | Hecho | `src/asm.js` | Dos pasadas, etiquetas, expresiones, directivas de datos, errores con número de línea |
| Kernel en ensamblador | Hecho | `os/kernel.asm` | Arranque, trampas, 71 llamadas al sistema, manejo de fallas, carga de programas desde el disco, dibujo de rectángulos y de texto con letra propia |
| Planificador de procesos | Hecho | `os/kernel.asm` (`schedule`) | Round-robin con desalojo por temporizador, proceso idle, bloqueo por teclado y por espera |
| Asignador de memoria | Hecho | `os/kernel.asm` (`kmalloc`, `kfree`) | First-fit con lista de libres ordenada y fusión de bloques contiguos |
| Shell | En parte | `os/programs/sh.asm` | Comandos internos, programas con argumentos en primer y segundo plano, tuberías de hasta cuatro programas (`ls | buscar paq | wc`), redirección con `>`, `>>` y `<`, variables (`d=nota`, `$d`), códigos de salida (`$?`) y guiones con condiciones, bucles y argumentos (`correr ARCHIVO ARGS`, `si`, `mientras`) historial de órdenes (flecha arriba), variables que heredan los programas, cuentas con enteros (`calc`, `menor`, `mayor`), edición del renglón con el cursor (flechas izquierda y derecha), guiones que corren otros guiones (hasta 4 anidados) y Tab que completa nombres de órdenes, archivos y carpetas. Falta: funciones, `correr` en una tubería, listar las opciones cuando Tab encuentra varias |
| Máquina virtual | En parte | `src/cpu.js` | CPU, 4 MB de memoria, consola, teclado, temporizador, disco de 1 MB, pantalla de 320x200 con 256 colores, ratón, placa de red, reloj en milisegundos, mando de juegos y cuadro retenido (lo dibujado no se ve hasta que el programa lo presenta). Falta: sonido |
| Sistema de archivos | En parte | `os/kernel.asm`, `src/pfs.js` | PFS: archivos y carpetas en un disco persistente; abrir, leer, escribir desde cero, agregando al final o en el medio, moverse por un archivo, achicarlo, borrar (también una carpeta con lo que tiene adentro), renombrar, mover y listar, con rutas y una carpeta actual por proceso, una marca de solo lectura por archivo, la fecha en que cambió cada uno, más de un nombre para el mismo archivo, archivos con huecos, usuarios (cada archivo y cada carpeta tiene un dueño y un permiso para los demás) grupos de usuarios, enlaces por ruta, también a carpetas, y claves con inicio de sesión. Falta: más de un grupo por usuario y un grupo propio por archivo, y de las fechas solo hay la de la última modificación |
| Lenguaje y compilador | En parte | `src/pampa.js` | Pampa: enteros, variables, arreglos, funciones con recursión, `si`/`mientras`, textos y llamadas al sistema. Genera código P32. El compilador corre en el navegador o en Node, no dentro de PampaOS. Falta: estructuras, tipos, varios archivos, optimización |
| Gestor de ventanas | En parte | `os/kernel.asm` (`wm_*`) | Hasta 6 ventanas con marco y título, cada una con su propia superficie. Se arrastran, un clic las trae al frente y se cierran con su botón. Una ventana puede pedir el teclado. Falta: cambiar de tamaño, minimizar, puntero propio |
| Kit de interfaz | En parte | `os/kernel.asm` (`sys_wbutton`, `sys_wevent`) | Botones, texto y eventos de clic y de teclado, usables desde Pampa. Falta: cuadros de texto, listas, menús, que el botón se vea apretado |
| Editor de texto | En parte | `os/programs/editor.pampa` | Con ventana, escrito en Pampa: abre, edita con cursor y flechas, guarda. Falta: archivos de más de 4000 bytes, líneas de más de 48 letras, acentos, copiar y pegar, buscar, deshacer |
| IDE | En parte | `web/main.js`, `os/programs/editor.pampa` | El fuente se edita adentro de PampaOS y la página lo abre del disco y lo compila. El compilador sigue corriendo afuera, compilar reinicia la máquina, y el editor solo abre fuentes con líneas de hasta 48 letras. Falta: compilar adentro, ver los errores en el editor, depurador |
| Control de versiones | En parte | `os/programs/vc.pampa` | `vc`, escrito en Pampa: guarda versiones de un archivo con un mensaje, las lista, las muestra, compara y vuelve a una anterior. Falta: varios archivos en un mismo cambio, ramas, fusiones, guardar solo las diferencias, compartir entre máquinas |
| Gestor de paquetes | En parte | `os/programs/paq.pampa`, `src/paq.js` | `paq`, escrito en Pampa: instala, actualiza y quita paquetes con dependencias, sin pisar archivos ajenos. Los paquetes vienen en el disco. Falta: traerlos de un repositorio (no hay red todavía), firmas, rangos de versiones, instalar solo las dependencias que falten |
| Base de datos | En parte | `os/programs/bd.pampa` | `bd`, escrito en Pampa: tablas con columnas, agregar, ver, contar, cambiar y borrar filas con una condición (`donde COL OP VALOR`), y cambios que no dejan la tabla a medias. Falta: índices, tipos de columna, varias condiciones, ordenar, unir tablas, transacciones, y que otros programas la usen sin pasar por `bd` |
| Protocolo de red | En parte | `src/net.js`, `os/kernel.asm` (`net_*`), `os/programs/servidor.pampa` | Placa de red y concentrador simulados, paquetes con puertos y suma de control en el kernel, y encima un protocolo propio de pedido y respuesta con acuses y repeticiones. Anda con un cable que pierde, repite y daña una de cada diez tramas (está probado con esa proporción; con un cable mucho peor una página puede quedar a medias y el navegador lo avisa). No es TCP/IP ni sale a Internet. Falta: conexiones, nombres de máquina, más de un puerto por proceso, control de congestión |
| Servidor web | En parte | `os/programs/servidor.pampa` | `servidor`, escrito en Pampa: entrega los archivos del disco a otra máquina o a la misma. Falta: hablar HTTP, atender más de un pedido a la vez, elegir qué archivos se publican, páginas armadas por un programa |
| Navegador | En parte | `os/programs/navegador.pampa` | `navegador`, escrito en Pampa: de texto, en la terminal. Pide una página, entiende títulos, párrafos, listas y enlaces, sigue enlaces por número y vuelve atrás. Falta: imágenes, estilos, formularios, guiones, páginas de más de 8000 bytes, mostrarlo en una ventana |
| Algoritmo de cifrado | En parte | `os/programs/cifra.pampa`, `os/lib/h64.pampa` | `cifra`, escrito en Pampa: un cifrador de bloques propio (16 vueltas, bloque de 64 bits, en modo contador), claves sacadas de una palabra con un resumen propio (H64, también en `resumen`) y un sello que descubre la clave equivocada o un archivo cambiado. Es para aprender: nadie lo analizó, el resumen es de 64 bits y la máquina no tiene azar de verdad. No sirve para proteger secretos reales. Falta: claves públicas, firmas, intercambio de claves |
| Blockchain | En parte | `os/programs/cadena.pampa` | `cadena`, escrito en Pampa: bloques enganchados por su resumen, prueba de trabajo, revisión que descubre cualquier cambio, y `cadena traer N`, que baja la cadena de otra máquina por la red y la adopta si es válida y más larga. Es para aprender. Falta: firmas, transacciones y saldos, nodos que se avisan solos, dificultad que se ajusta; con una prueba de trabajo de menos de un segundo cualquiera puede rehacer la cadena entera |
| Motor de videojuegos | En parte | `os/lib/motor.pampa`, `os/programs/tero.pampa` | Un motor en Pampa (`#usar motor`): mapa de 20x12 baldosas, hasta 16 personajes de 16x16 con velocidad, choques contra baldosas y entre personajes, repintado solo de lo que cambió, ritmo fijo de cuadros con el reloj, mando y azar. Se apoya en cinco llamadas nuevas del kernel (`sprite`, `mando`, `milis`, `dormir`, `presentar`). Trae un juego de muestra, `tero`. Falta: sonido, mapas más grandes que la pantalla (desplazamiento), animación por cuadros, personajes de otros tamaños, física (gravedad, saltos) |
| Hipervisor | En parte | `os/hiper.asm` | Un monitor en ensamblador que arranca en lugar del kernel en una máquina de 12 MB y corre adentro dos PampaOS sin modificar, cada uno con 4 MB, su disco de 1 MB y su consola. Funciona por trampa y emulación: el kernel invitado corre en modo usuario y cada instrucción privilegiada o acceso a un dispositivo lo resuelve el hipervisor. Reparte el procesador entre los invitados, cambia cuál se ve con una tecla y si un invitado se rompe detiene solo a ese. Las pruebas comparan un invitado letra por letra con la máquina sola y le tiran invitados hostiles. Falta: más de dos invitados o crearlos y reiniciarlos en marcha, red para los invitados, pantalla del hipervisor en la página, un hipervisor adentro de otro |

Una pieza figura como hecha solo si funciona de verdad y tiene pruebas en `test/`.

## Cómo está armado

```
src/isa.js       conjunto de instrucciones de P32 (lo comparten emulador y ensamblador)
src/cpu.js       emulador
src/asm.js       ensamblador
src/pfs.js       el sistema de archivos visto desde afuera: crea el disco e instala los programas
src/pampa.js     compilador del lenguaje Pampa a ensamblador de P32
src/paq.js       arma los archivos de paquete (.paq)
src/net.js       concentrador que une las placas de red de varias máquinas
src/video.js     paleta de colores y paso de la pantalla de la máquina a la página
src/build.js     ensambla el kernel, compila y ensambla los programas, y arma el disco
os/kernel.asm    kernel
os/hiper.asm     hipervisor: arranca en lugar del kernel y corre dos PampaOS invitados
os/lib/          números de llamadas al sistema, rutinas comunes de los programas, dibujos de las letras (font.txt) y el resumen H64 que comparten varios programas en Pampa (h64.pampa)
os/programs/     shell, utilidades y ejemplos, en ensamblador (.asm) y en Pampa (.pampa)
os/paquetes/     lo que traen los paquetes que vienen en el disco
os/sitio/        las páginas de ejemplo que entrega el servidor web
web/, index.html página con la terminal y el panel de la máquina
test/            pruebas (node --test)
```

### El procesador P32

- 16 registros de 32 bits (`r0` a `r15`; `r14` es el puntero de pila).
- Instrucciones de una palabra, con una segunda palabra cuando llevan un inmediato o una dirección.
- Dos modos. En modo usuario toda dirección se suma a `base` y se compara con `limit`: un proceso ve su memoria desde 0 y no puede salir de ella. Las instrucciones que tocan registros de control son privilegiadas. Un bit del registro de estado (`TW`) hace que esperar una interrupción (`WFI`) también lo sea: lo usa el hipervisor.
- Trampas por llamada al sistema, temporizador, teclado y fallas (instrucción ilegal, memoria, división por cero).
- Dispositivos mapeados en memoria a partir de `0xFFFF0000`, solo accesibles desde el kernel.

### El kernel

- Cada proceso recibe 32 KB propios, pedidos al asignador del kernel y puestos en cero antes de usarse.
- El temporizador interrumpe cada 20.000 ciclos y el planificador pasa al siguiente proceso listo.
- Una llamada que no puede completarse (leer una tecla, esperar a otro proceso) bloquea al proceso y se repite cuando lo despiertan.
- Si un proceso comete una falla, el kernel lo termina, avisa por consola y el resto sigue andando.
- El kernel corre con interrupciones apagadas; una falla dentro del kernel detiene la máquina con un mensaje.

### Las tuberías

`A | B` lanza los dos programas a la vez y hace que lo que A escribe lo lea B. Se pueden encadenar hasta cuatro: `cat notas | buscar pampa | cabeza 5 | wc`.

- **En el kernel** una tubería es una cola de 256 bytes; hay tres. Un proceso lanzado con una tubería de salida no cambia en nada: sigue llamando a `putc` y `puts`, y el kernel manda esos bytes a la cola en vez de a la consola. Con una de entrada, `getc` saca de la cola en vez del teclado. Por eso sirven los programas que ya estaban (`ls`, `fib`, `cat`) sin tocarlos.
- **Bloqueos.** El que escribe en una cola llena se duerme hasta que el otro lea, y el que lee de una vacía hasta que el otro escriba. Un `puts` que se queda a mitad de un texto sigue después desde donde quedó.
- **El final.** Cuando ya no queda nadie que escriba, el que lee recibe -1. Si igual vuelve a pedir (un programa pensado para el teclado, que no sabe de finales), el kernel lo termina, para que no quede dando vueltas. Al revés, al que escribe cuando ya no queda nadie que lea también se lo termina: así `ls | cabeza 2` no deja a `ls` colgado.
- **La shell** crea las tuberías, lanza cada programa con las suyas (`SYS_SPAWNIO`), las suelta y espera a todos. Mientras no las suelta, nadie ve un final falso porque el vecino todavía no arrancó. Si un programa no existe o no entra, termina los que ya había lanzado. Ctrl+C corta la tubería entera.
- **Programas que leen de una tubería**: `wc`, `cat` y `guardar ARCHIVO` (deja en un archivo lo que le llega: `ls | guardar lista`), y del paquete `texto`, `buscar PALABRA` y `cabeza [N]`. Preguntan con `SYS_PIPED` si su entrada es una tubería; sin tubería y sin archivo dicen cómo se usan en vez de quedarse esperando al teclado. En Pampa: `por_tuberia(0)` y `leer_tecla()`, que devuelve -1 al final.

### Redirección, variables y guiones

Todo esto está en el shell (`os/programs/sh.asm`). Lo único que le pidió al kernel fue, después, poder agregar al final de un archivo, para el `>>`.

- **Redirección.** `prog > archivo` es una tubería con un `guardar -s archivo` al final (`guardar -a archivo` si es `>>`, que agrega en vez de empezar de cero), y `prog < archivo` una con un `cat archivo` al principio. El shell las arma solo. Por eso cada una cuesta un proceso y una de las tres tuberías, y cuentan en el tope de cuatro programas: `a | b | c > f` entra, `a | b | c | d > f` no. Van en cualquier lugar de la línea, una de cada una. Antes de lanzar nada el shell prueba que el archivo de `<` se pueda abrir, porque si no el mensaje de error de `cat` le llegaría al programa como si fuera su entrada.
- **Variables.** `NOMBRE=TEXTO` guarda (hasta 8, nombre de hasta 15 letras, texto de hasta 47) y `NOMBRE=` borra. `$NOMBRE` se reemplaza por su texto antes de mirar la línea, así que una variable puede traer un archivo, un programa o un pedazo de tubería. Una que no existe no pega nada; un `$` que no va seguido de una letra queda como está. `vars` las muestra. Son del shell: los programas no las reciben.
- **Variables heredadas.** Los programas que lanza el shell (y los que esos lancen) reciben una copia de sus variables: en Pampa, `variable(nombre, bufer)` deja el valor en un búfer de 48 bytes y devuelve su largo, o -1 si no hay una con ese nombre (`SYS_GETENV`). Una shell abierta con `como` empieza con las variables de la de afuera, y lo que cambia adentro queda adentro. `entorno` las muestra y `entorno NOMBRE` dice el valor de una. El shell se las pasa al kernel cada vez que una cambia (`SYS_SETENV`); un programa no puede cambiar las del shell que lo lanzó. No son secretas: las ve cualquier programa que se lance, también uno de otro usuario con `como`.
- **Signos protegidos.** Entre comillas, o después de una barra invertida, `| < > $` son letras comunes. Las comillas le siguen llegando al programa, como siempre (`bd` las usa para valores con espacios); la barra invertida no. Adentro del shell, un signo protegido viaja con el bit alto puesto hasta el momento de lanzar el programa: así el código que parte la línea en barras no tuvo que cambiar.
- **Guiones.** `correr ARCHIVO` lee el archivo de a un renglón y lo ejecuta como si se lo hubiera escrito, sin mostrarlo. `#` empieza un comentario. Un error en un renglón no corta el guion. Lo que el guion cambia (carpeta, variables) queda, porque lo corre el mismo shell. Un guion se escribe con el editor (`bg editor tarea`).
- **Códigos de salida.** Cada programa termina con un número: 0 si anduvo bien y otro si no. Los programas del sistema dejan 1 cuando muestran un error o su forma de uso; `buscar` deja 1 si no encontró nada. El kernel pone 128 si el programa terminó por una falla, 129 si lo terminó otro y 130 si lo cortó Ctrl+C; el shell pone 127 si la orden no existe y 1 si una orden suya falla. `$?` es el código de la última orden; en una tubería cuenta el último programa, y `como USUARIO ORDEN` deja el de la orden. En Pampa, `codigo(n)` elige con qué número termina el programa (`SYS_CODE`) y `codigo_de(pid)` dice con cuál terminó uno que lanzó (`SYS_CHILD`).
- **Condiciones y bucles.** En un guion, `si ORDEN` … `sino` … `fin` ejecuta una parte o la otra según la orden haya terminado con 0 o no, y `mientras ORDEN` … `fin` repite mientras termine con 0. `si no ORDEN` y `mientras no ORDEN` lo dan vuelta. Para las condiciones hay dos órdenes que no muestran nada: `existe RUTA` e `igual A B` (la primera palabra contra el resto). Los bloques van uno adentro de otro, hasta 8; lo que está en una parte salteada no se ejecuta ni se expande.
- **Cuentas.** `calc NOMBRE A OP B` guarda en una variable el resultado de una cuenta con dos enteros: `calc i $i + 1`. Las cuentas son `+`, `-`, `*`, `/` (descarta el resto) y `%` (el resto). `menor A B` y `mayor A B` comparan dos números y sirven de condición: `mientras menor $i 10`. Los números son de 32 bits, así que pasado 2147483647 dan la vuelta. Una cuenta mal escrita, o dividir por cero, avisa, deja `$?` en 1 y no toca la variable; `menor` y `mayor` con algo que no es un número dejan 2. Una sola cuenta por orden: no hay paréntesis ni `1 + 2 + 3`.
- **Argumentos.** `correr ARCHIVO uno dos` le pasa al guion `$1` = uno y `$2` = dos, hasta `$9`; uno que no le pasaron queda vacío. Fuera de un guion, `$1` queda escrito tal cual.
- **Un guion corre otro.** `correr ARCHIVO` también va adentro de un guion: el de afuera espera, y cuando el de adentro termina sigue en su renglón, con sus argumentos y sus bloques como estaban. El de adentro recibe sus propios `$1`..`$9`. `$?` queda con el código de la última orden del de adentro, así que `si correr prueba` y `mientras correr paso` deciden con eso. Van hasta 4 uno adentro de otro; el quinto no corre, avisa y deja 1, y por eso un guion que se llama a sí mismo termina. Si el archivo no existe, el que lo llama sigue. Un bloque mal armado en el de adentro, o Ctrl+C, corta toda la cadena.
- **Ctrl+C** corta el guion entero, también un `mientras` que no termina, y deja `$?` en 130.
- **Historial.** El shell recuerda las últimas 16 órdenes escritas en el teclado: la flecha arriba trae la anterior (y las de antes, una por vez) y la flecha abajo vuelve; se puede seguir escribiendo después de traer una. Dos iguales seguidas quedan una vez, y lo que corre un guion no entra. `historial` las lista. Está en la memoria del shell: no se guarda en el disco y cada shell abierta con `como` tiene el suyo.
- **Edición del renglón.** Las flechas izquierda y derecha mueven el cursor por lo que se está escribiendo: lo que se tipea entra donde está el cursor, Retroceso borra la letra de la izquierda y Suprimir la de abajo. Sirve también sobre una orden traída del historial. La terminal solo escribe y borra al final, así que un cambio en el medio vuelve a dibujar el renglón; para mostrar el cursor entiende dos códigos que lo mueven sin tocar el texto (17 y 18). No hay teclas para ir al principio o al final, ni para saltar de a palabras. En la terminal del hipervisor el renglón queda bien pero el cursor se dibuja siempre al final.
- **Tab completa nombres.** Tab termina la palabra que está a la izquierda del cursor. La primera palabra del renglón es una orden: se busca entre las internas, lo que hay en la raíz (donde están los programas) y lo de la carpeta actual; atrás de una barra vertical, lo mismo sin las internas. Las demás palabras son archivos de la carpeta actual, y con una barra en la palabra (`docs/no`, `/sal`, `../no`) se busca solo en esa carpeta. Si coincide un solo nombre queda entero, con una barra atrás si es una carpeta y un espacio si es una orden o un archivo; si a la derecha del cursor ya hay un espacio no se agrega otro. Si coinciden varios se agrega lo que tienen en común, y si no hay nada en común el renglón no cambia: las opciones no se listan. Lo que no entra en las 62 letras del renglón no se agrega. Una carpeta privada de otro no se mira, y quien está parado en una carpeta a la que no podría volver solo completa con lo que tiene a mano. No completa variables, ni usuarios, ni los argumentos de cada orden: después de `bg` o de `como ana` busca archivos, no programas. En la página, Tab ya no salta al control siguiente mientras se escribe en la terminal; Shift+Tab sí vuelve al anterior. A un programa que lee el teclado, y a una ventana que lo pidió, le llega como la tecla 9: `bd` la toma como un espacio, los que leen un renglón o editan texto (`navegador`, `adivina`, `clave`, `editor`) la ignoran, y a los que leen texto del teclado (`wc`, `guardar`) les llega como una letra más. Un enlace por ruta a una carpeta se completa como un archivo: con un espacio, sin la barra. La terminal del hipervisor no manda Tab.
- **Los espacios del final no cuentan.** `cat saludo ` con un espacio atrás es lo mismo que `cat saludo`: el shell saca los espacios del final de una orden antes de pasársela a un programa o a una orden interna, igual que ya hacía en cada tramo de una tubería. Vale en el teclado y en un guion. Por eso `escribir nota hola ` guarda `hola`, sin el espacio. El valor de una variable sí lo conserva (`v=dos ` guarda `dos `), pero si esa variable queda al final del renglón (`escribir nota $v`) su espacio se saca con los demás. Un renglón que después de pegar las variables queda en blanco no es una orden: no hace nada y deja `$?` en 0. El historial guarda el renglón como se escribió.

### El disco y el sistema de archivos PFS

- El disco es un dispositivo de la máquina: el kernel le pide leer o escribir un sector de 512 bytes por vez.
- Sector 0: superbloque. Sectores 1 a 16: tabla de asignación, que encadena los sectores de cada archivo. Sectores 17 a 24: directorio de 128 entradas (nombre de hasta 19 caracteres, tamaño, primer sector). Sector 25: la fecha de cada entrada. El resto son datos.
- Ese es el formato 3 del disco. El formato 2 no tenía el sector de fechas (datos desde el 25), y el 1 tenía además un directorio de 64 entradas (sectores 17 a 20) y los datos desde el 21. El kernel monta los tres: al arrancar lee la versión del superbloque y de ahí saca cuántas entradas hay, si hay fechas y dónde empiezan los datos, así que un disco viejo se sigue usando tal cual, con su tope de 64 o sin fechas.
- La página pasa los discos guardados de los formatos 1 y 2 al 3 (`upgrade` en `src/pfs.js`). El directorio y las fechas crecen sobre los primeros sectores de datos (del 21 al 25 en el formato 1, el 25 en el 2), así que lo que haya ahí se muda a sectores libres y se corrige el enlace que llevaba a cada uno; las entradas no cambian de número. Se hace sobre una copia, y antes de usarla se lee de vuelta cada archivo y se compara con el original. Si no hay sectores libres para mudar lo que estorba (cinco como mucho desde el formato 1, uno desde el 2), o el disco tiene algo que no cierra, no se convierte y sigue en su formato. El disco como estaba antes de convertirlo queda guardado aparte en el navegador (clave `antes-de-128` si era del formato 1 y `antes-de-fechas` si era del 2; ninguna se vuelve a escribir); hoy no hay un botón para volver a él.
- El kernel ya no lleva los programas adentro: `sh`, `ls` y los demás son archivos del disco y se cargan de ahí al ejecutarlos.
- Al terminar un proceso, el kernel cierra los archivos que haya dejado abiertos. Un archivo abierto no se puede borrar ni reemplazar.
- La página guarda el disco en el navegador (IndexedDB) y reinstala los programas del sistema en cada arranque.
- Un archivo se abre para leer (modo 0), para escribir desde cero (1) o para agregar al final (2). Agregar no copia nada: el kernel recorre la cadena hasta el último sector, deja ahí la posición y de ahí en más es una escritura común. Si el tamaño que dice la entrada no coincide con su cadena (un disco dañado), devuelve error en vez de escribir. En el shell es `prog >> archivo`, y a mano `prog | guardar -a archivo`.
- **Moverse y escribir en el medio.** `SYS_SEEK` (en Pampa, `mover(fd, posicion)`) lleva la posición de un archivo abierto a cualquier byte, de 0 al tamaño (en modo 3 también más allá: ver Huecos); con -1 va al final y devuelve dónde quedó, que es la forma de saber cuánto mide. El kernel no guarda una lista de los sectores de cada archivo: camina la cadena desde el primero, así que ir lejos cuesta un paso por sector. El modo 3 de abrir ("cambiar") deja leer y escribir sobre lo que el archivo ya tiene: escribir pisa los bytes que haya en ese lugar, y si se pasa del final el archivo crece. Es de uno solo (nadie más lo abre mientras tanto) y no crea el archivo si no está. Los modos 1 y 2 siguen siendo para escribir en orden y no se mueven. Una escritura que no hace crecer al archivo solo toca sus sectores de datos; la tabla y el directorio no se reescriben.
- Programas nuevos: `parche ARCHIVO POSICION TEXTO` escribe el texto encima de lo que hay desde esa posición, y `cola ARCHIVO [N]` muestra los últimos N renglones (10 si no se dice) yendo al final y caminando para atrás, sin leer el archivo entero.
- **Achicar.** `SYS_TRUNC` (en Pampa, `cortar(fd, tamaño)`) deja un archivo abierto en modo 3 del largo que se le pide, de 0 al que tiene, y los sectores que sobran vuelven al disco en la misma escritura de la tabla y el directorio. Si la posición quedaba más allá del corte, pasa al final nuevo. No agranda. El programa `cortar ARCHIVO TAMAÑO` lo usa; en un disco lleno es la forma de recuperar lugar sin borrar el archivo entero.
- En un disco dañado, `cortar` devuelve error si se le pide un tamaño al que la cadena de sectores no llega (el archivo decía ser más largo de lo que es) o si la cadena vuelve sobre sí misma (cortarla soltaría sectores que quedan en uso). Cortar a un tamaño que la cadena sí tiene corrige el dato, y cortar a 0 funciona siempre y deja el archivo sano. Si la cadena es más larga que el tamaño, cortar al mismo tamaño suelta lo que sobraba.
- **Solo lectura.** `SYS_PROTECT` (en Pampa, `proteger(ruta, modo)`; en el shell, `proteger ARCHIVO` y `proteger -n ARCHIVO`) pone o saca una marca en la entrada de directorio del archivo, en un byte que sobraba: no cambia el formato del disco y los discos anteriores lo tienen en 0. Un archivo marcado se lee, se copia y se ejecuta, pero el kernel no deja abrirlo para escribir (modos 1, 2 y 3), cortarlo, borrarlo, renombrarlo ni reemplazarlo con otro, y `rm -r` no borra una carpeta que tenga uno adentro. `ls` lo muestra con "solo lectura". No se marca un archivo que alguien está escribiendo, ni una carpeta. La copia de un archivo marcado nace sin marca. `paq` no actualiza ni quita un paquete que tenga un archivo marcado: avisa cuál es y no toca nada.
- **Fechas.** Cada archivo y cada carpeta guarda cuándo cambió por última vez: se anota al crearlo, al escribirlo (desde cero, agregando o en el medio) y al achicarlo; cambiarle el nombre, mudarlo de carpeta o protegerlo no la toca, y la copia de un archivo nace con la fecha de la copia. `ls` la muestra al final del renglón y `fecha ARCHIVO` la dice; `fecha` sola da la fecha y la hora. Las llamadas son `SYS_NOW`, `SYS_FDATE` y `SYS_DATESTR` (en Pampa, `fecha()`, `fecha_de(ruta)` y `fecha_texto(fecha, bufer)`). La máquina tiene para eso un reloj de fecha (un registro que da los segundos desde 1970), que la página alimenta con la hora del navegador y que los invitados del hipervisor también ven.
- Lo que las fechas no son: hay una sola por archivo (la de la última modificación; no se guarda cuándo se creó ni cuándo se leyó), van en hora local sin huso horario (si cambia la hora del navegador, las fechas viejas no se corrigen), tienen precisión de un segundo y se muestran al minuto, y el número de 32 bits llega hasta enero de 2038. Los programas del sistema, que la página reinstala en cada arranque, y los archivos de antes de la conversión no tienen fecha: `ls` los muestra como siempre. Un disco de formato 1 o 2 que no se pudo convertir sigue sin fechas. En las pruebas la máquina no tiene calendario, salvo en las que lo ponen.
- **Más de un nombre.** `SYS_LINK` (en Pampa, `enlazar(archivo, nombre)`; en el shell, `ln ARCHIVO NOMBRE`) le da otro nombre al mismo archivo, en cualquier carpeta. No es una copia: lo que se escribe por un nombre se lee por los otros, y el tamaño, la marca de solo lectura y la fecha son del archivo. `rm` saca un nombre y el contenido se va recién con el último; `rm -r` de una carpeta deja el contenido si le queda un nombre afuera. Un programa se lanza por cualquiera de sus nombres. `ls` dice cuántos tiene ("2 nombres") cuando son más de uno, y `SYS_NLINK` (`cuantos_nombres(ruta)`) lo devuelve. No cambia el formato del disco: una entrada del directorio es la dueña del contenido y cada nombre más es una entrada de otro tipo que la señala por su número; cuando la dueña se borra, otro nombre hereda el contenido, la marca y la fecha, así que desde afuera no se nota cuál es cuál.
- Lo que los nombres no son: solo para archivos (no hay otro nombre para una carpeta; para eso están los enlaces por ruta, más abajo), no pueden quedar apuntando a algo que no existe, y cada uno ocupa una de las 128 entradas del directorio. Mientras el archivo está abierto no se le saca ni se le cambia ningún nombre, y a uno de solo lectura tampoco. `mv` de un nombre a otro del mismo archivo no hace nada. Los programas que guardan armando un archivo aparte y renombrándolo (`bd`, `vc`, `paq`, `cadena`, `cifra`) y el botón "Compilar y guardar" de la página separan el nombre que escriben: ese queda con lo nuevo y los otros con lo de antes. El editor, `escribir`, `>`, `>>`, `parche` y `cortar` escriben en el archivo, se lo nombre como se lo nombre. Un nombre que se llame como un programa del sistema se pierde en la carga siguiente de la página, que reinstala el programa (el archivo sigue con sus otros nombres). Al revés, otro nombre para un programa del sistema (`ln hola saludo`) se conserva mientras el programa no cambie; cuando llega una versión nueva, ese nombre se queda con la anterior.
- La marca no es un permiso: la saca con `proteger -n` cualquiera que pueda cambiar el archivo, y mientras está puesta frena también al dueño y al sistema (los permisos están más abajo, en Usuarios). Sirve contra los descuidos (un `>` o un `rm` de más), no contra otro que quiera borrar. La página respeta la marca al guardar un programa compilado, salvo con los programas del sistema, que se reinstalan en cada arranque y conservan la marca.
- **Huecos.** En modo 3, `SYS_SEEK` puede pasar del final, hasta el tamaño del disco (1 MB). Moverse no agranda el archivo; lo que se escriba ahí, sí, y lo que queda en el medio es un hueco: se lee como ceros y no ocupa sectores (`parche nota 100000 lejos` deja un archivo de 100005 bytes que ocupa dos sectores; `df` lo muestra). Escribir en un hueco lo va llenando, de a un sector. `cortar` puede cortar adentro de uno y `rm` devuelve solo lo que estaba ocupado. No cambia el formato del disco: en la cadena de sectores, cada enlace lleva en sus 16 bits de abajo el sector que sigue y arriba cuántos sectores vacíos hay antes de él.
- Lo que los huecos no son: una copia no los conserva (`cp` lee ceros y los escribe, y lo mismo hace cualquier programa que copie leyendo, así que la copia de un archivo con un hueco grande puede no entrar en el disco). `cat` muestra un archivo con huecos solo hasta el primer cero de cada tramo que lee, y `cola`, que es para texto, no muestra los bytes en cero y pasa de largo los tramos que son todo ceros. Nada muestra dónde están los huecos de un archivo ni cuánto ocupa de verdad, salvo la cuenta de `df`. Al llenar un hueco puede faltar lugar aunque el archivo "ya tenga" ese tamaño: la escritura devuelve menos de lo pedido. Leer un archivo largo con muchos huecos es más lento, porque cada sector que no sigue al anterior se busca desde el principio de la cadena.
- Lo que no hay: agrandar un archivo sin escribirle, ni moverse en lo que llega por una tubería.
- **Usuarios.** Cada proceso tiene un usuario, un número del 0 al 7 que heredan los programas que lanza. El 0 es el sistema: es el de la primera shell, puede todo y es el único que cambia de usuario (`SYS_SETUID`; en Pampa, `ser_usuario(n)`) o le cambia el dueño a algo (`SYS_CHOWN`, `cambiar_dueno(ruta, n)`). El cambio de usuario no tiene vuelta: vale para ese proceso y para lo que lance. `SYS_GETUID` (`usuario()`) dice cuál es.
- Cada archivo y cada carpeta es de quien lo creó, y el dueño elige qué pueden hacer los demás (`SYS_CHMOD`, `permiso(ruta, modo)`): **común** (lo leen y no lo cambian; así nace todo), **privado** (no lo leen, no lo copian ni lo corren, y a una carpeta privada no entran ni pasan por ella) o **compartido** (también lo cambian; en una carpeta compartida crean y borran). `SYS_OWNER` (`dueno_de(ruta)`) dice de quién es y cómo está. Todo va en el byte de la marca de solo lectura (un bit para la marca, tres para el dueño, dos para el permiso), así que no cambia el formato del disco y anda también en los formatos 1 y 2.
- El kernel lo mira en todo lo que lee, cambia, crea o borra: abrir, lanzar un programa, entrar a una carpeta, borrar (`rm -r` no borra nada si adentro hay algo que no puede borrar), renombrar, `ln`, `proteger`, `cortar`. Para crear algo en una carpeta hay que poder cambiarla; en la raíz crea cualquiera. El dueño de una carpeta saca lo que haya adentro, sea de quien sea. Cada uno termina sus procesos y no los de otro. Para un nombre de más vale lo del archivo. El permiso se mira cada vez, no solo al entrar: quien ya estaba parado en una carpeta que pasa a ser privada, o cambia de usuario estando adentro, no puede usarla (sí lanzar los programas de la raíz e irse). Y un archivo que reemplaza a otro con `mv` o `renombrar` queda con el dueño y el permiso del reemplazado, para que guardar armando un archivo aparte no vuelva común uno privado.
- En el shell: `usuario NOMBRE` crea un usuario (hay lugar para siete) y `usuario` los muestra; `quien` dice cuál sos; `como USUARIO ORDEN` corre una orden con ese usuario y `como USUARIO` abre una shell suya, con el nombre en el indicador, de la que se vuelve con `salir`; `dueno ARCHIVO [USUARIO]` y `permiso ARCHIVO comun|privado|compartido`. `ls` dice de quién es lo que no es del sistema, y si es privado o compartido. Los nombres están en el archivo `/usuarios` (`1 ana`), que solo vale si es del sistema: el kernel no sabe de nombres. Un usuario nuevo puede quedar con el número de uno que ya no está, y con sus archivos; empieza sin grupo.
- **Enlaces por ruta.** `SYS_SYMLINK` (en Pampa, `enlazar_ruta(destino, nombre)`; en el shell, `ln -s DESTINO NOMBRE`) crea un nombre que lleva a una ruta. Quien pasa por ese nombre sigue por el destino, que puede ser un archivo, una carpeta o algo que no existe (un enlace roto). Un destino sin barra adelante se busca desde la carpeta donde está el enlace, no desde donde uno está. `SYS_READLINK` (`destino_de(ruta, bufer)`) dice adónde lleva, y `ls` lo muestra como `nombre   enlace a destino`. En el disco es una entrada de tipo 3 cuyo contenido, un sector, es el destino: no cambia el formato y anda en los formatos 1 y 2.
- Qué lo sigue y qué no: abrir (escribir por un enlace roto crea el destino), lanzar un programa, entrar a una carpeta, `proteger`, `fecha`, `dueno`, `permiso` y `ln` a secas hablan del destino. `rm`, `rm -r` y `mv` trabajan sobre el enlace: `rm -r` de un enlace a una carpeta saca el enlace y deja la carpeta. `mv ARCHIVO ENLACE` reemplaza el enlace por el archivo, aunque el enlace lleve a una carpeta: para mudarlo adentro hay que nombrar la carpeta. Los permisos son los del destino; el enlace es de quien lo crea, y lo borra quien puede borrar ese nombre.
- Lo que los enlaces por ruta no son: el destino tiene hasta 63 letras, y la ruta armada al seguirlo también (una más larga falla, no se recorta). Se siguen hasta ocho por llamada, así que uno que da vueltas responde "no existe" en vez de colgar la máquina. Un enlace roto, uno que da vueltas y uno a algo privado de otro responden lo mismo. `dueno` y `permiso` sobre un enlace hablan del destino, así que no hay orden que diga de quién es el enlace. `cd` por un enlace queda en la carpeta de verdad: el indicador muestra la ruta real y `cd ..` sube a la que la contiene. Los programas que guardan armando un archivo aparte y renombrándolo (`bd`, `vc`, `paq`, `cadena`, `cifra`) reemplazan el enlace por un archivo en vez de escribir por él. Y desde afuera de la máquina no se siguen: "Compilar y guardar" sobre un enlace lo reemplaza, y reinstalar el sistema pisa un enlace que tenga el nombre de un programa suyo.
- **Claves e inicio de sesión.** `clave sistema` le pone clave al sistema, y desde el arranque siguiente la máquina no muestra el indicador: pide usuario y clave (`entrar`), abre la shell de ese usuario y, cuando sale con `salir`, vuelve a pedirlos. Después `clave ana` le pone clave a cada uno; cada uno cambia la suya con `clave`, diciendo antes la que tiene. Con claves puestas, `como USUARIO` le pide la clave del otro a quien no es el sistema. Para sacarlas todas, el sistema borra `/claves`.
- Dónde están: en `/claves`, del sistema y privado, un renglón por usuario con una sal y el resumen H64 de la sal, el número y la clave, vuelto a resumir 400 veces. La clave no se guarda ni se muestra al escribirla. Un `/claves` que no sea un archivo de verdad, del sistema y privado, no vale: no traba la máquina ni sirve para entrar.
- **Programas prestados.** `como` y `clave` hacen cosas que solo el sistema puede (cambiar de usuario, tocar `/claves`) aunque los lance otro. Para eso un programa puede estar prestado (`SYS_LEND`; en Pampa, `prestar(ruta, modo)`; en el shell, `permiso PROGRAMA prestado` y `propio`): corre con el usuario de su dueño y no con el de quien lo lanza, y `SYS_CALLER` (`llamador()`) le dice quién fue. Solo el sistema presta un programa; una copia no está prestada, y escribirlo o cambiarle el dueño le saca la marca. `ls` los muestra con "prestado". La página vuelve a prestar `como` y `clave` cada vez que instala el sistema.
- Lo que cuida la sesión: Ctrl+C termina el programa que está adelante y nunca a una shell ni al `como` que la sostiene; nadie termina con `matar` lo que el sistema lanzó para él; y al salir de una sesión `entrar` termina todo lo que quedó corriendo, para que un programa en segundo plano no lea el teclado del que viene. Un usuario o una clave equivocados responden lo mismo, después de un segundo.
- Lo que las claves no son: cuidan adentro de la máquina, no afuera. Quien tiene la página tiene el disco: "Compilar y guardar", el almacenamiento del navegador y el botón "Formatear disco" pasan por arriba de todo esto, y esa es también la salida si se olvida la clave del sistema. H64 es un resumen para aprender, de 64 bits y sin analizar. Fuera del inicio de sesión (una shell abierta con `como` desde otra) lo que deja corriendo un usuario sigue ahí cuando sale. Un programa propio que se llame `sh` no se corta con Ctrl+C (sí con `matar`). Y las teclas apretadas durante el segundo de espera después de un error caen en el pedido que sigue.
- **Grupos.** Cada usuario está en un grupo o en ninguno, y solo el sistema los arma (`SYS_GROUP`; en Pampa, `grupo(usuario, g)`; en el shell, `grupo ana ventas`, `grupo ana ninguno` y `grupo` para verlos). Un archivo o una carpeta con `permiso ARCHIVO grupo` (`SYS_CHMOD` en 3) es del grupo de su dueño: lo leen y lo cambian los que están en ese grupo, y para los demás es privado. En una carpeta del grupo los compañeros entran, crean y borran lo suyo; lo que hay adentro sigue siendo de cada uno, con su propio permiso. `ls` lo muestra con "del grupo".
- Dónde están: el grupo de cada usuario va en el superbloque del disco (ocho bytes que antes sobraban), que solo escribe el kernel; no cambia el formato y anda en los formatos 1 y 2. Los nombres de los grupos están en `/grupos`, que arma el programa `grupo`; el kernel los conoce por número, del 1 al 7. Borrar `/grupos` borra los nombres, no los grupos: cada usuario sigue en su número, y un grupo nuevo no toma un número que todavía tiene gente. Un grupo se deshace sacando a sus usuarios con `grupo USUARIO ninguno`.
- Lo que los grupos no son: un usuario no está en más de un grupo, y un archivo no tiene un grupo propio: es del grupo de su dueño, así que al cambiarle el dueño pasa al grupo del nuevo. El grupo se mira cada vez: sacar a alguien de un grupo lo deja afuera enseguida. Dos usuarios sin grupo no son compañeros. El sistema no tiene grupo. `comun`, `privado` y `compartido` le sacan la marca de grupo a un archivo. Y un compañero puede borrar un archivo del grupo, igual que con uno compartido.
- Lo que los usuarios no son: separan lo de cada uno y cuidan de los descuidos y de los programas que corren con otro usuario; sin clave del sistema, quien está en la primera shell es el sistema y pasa a ser cualquiera con `como`. No hay un permiso distinto para leer y para correr. Los nombres de lo que hay en una carpeta común se ven aunque los archivos sean privados. Lo que redirige la shell (`>`, `>>`, `<`) lo hace con el usuario de esa shell, no con el de `como`; el programa que `como` lanza sí queda unido a la tubería. Una orden rechazada por permisos responde lo mismo que si el archivo no existiera o no se pudiera cambiar. Y lo que se escribe desde afuera de la máquina (los programas del sistema, el botón "Compilar y guardar") no pasa por los permisos: un archivo nuevo queda del sistema, y uno que ya estaba conserva su dueño.

### Las carpetas

- Una carpeta es una entrada más del mismo directorio de 128. Cada entrada guarda, en tres bytes de lo que antes era la palabra "en uso", si está en uso, si es archivo o carpeta y en qué carpeta está (0 es la raíz; si no, el número de entrada de la carpeta más 1). Un disco de antes de las carpetas tiene esos bytes en 0, o sea todo en la raíz, y se sigue leyendo sin convertir nada.
- Donde va un nombre puede ir una ruta: `docs/nota`, `/docs/nota`, `../nota`. Cada proceso tiene su carpeta actual y la hereda de quien lo lanzó; `cd` es un comando interno del shell justamente por eso (un programa aparte solo se movería a sí mismo). Fuera de la raíz, el indicador la muestra: `/docs pampa> `.
- Llamadas nuevas: `SYS_MKDIR`, `SYS_CHDIR` y `SYS_GETCWD`. En Pampa, `crear_carpeta`, `ir_a` y `carpeta_actual`. Programas nuevos: `mkdir CARPETA` y `mv ORIGEN DESTINO`; `ls` acepta una carpeta y `rm` borra las vacías.
- `SYS_READDIR` devuelve 1 para un archivo de la carpeta actual, 2 para una carpeta, 3 para una entrada ocupada en otra carpeta (sin decir nada de ella) y 0 para una libre. Los programas que ya miraban solo el 1 siguieron andando sin tocarlos.
- Un programa escrito sin barra se busca primero en la raíz y después en la carpeta actual: un archivo que se llame `wc` en una carpeta no tapa al `wc` del sistema. Con barra (`./prog`, `docs/prog`) se busca solo donde dice.
- **Borrar una carpeta entera.** `SYS_RMTREE` (en Pampa, `borrar_todo(ruta)`; en el shell, `rm -r CARPETA`) borra una carpeta con todo lo que cuelga de ella, a cualquier profundidad. Lo hace el kernel y no un programa que recorra y borre de a uno, para que sea todo o nada: primero marca las entradas que cuelgan de la carpeta, después revisa que ninguna esté abierta y que ningún proceso esté parado adentro, y recién entonces borra y escribe la tabla y el directorio una sola vez. Si algo está en uso no borra nada. La raíz no se puede nombrar (`/`, `.` y `..` no sirven como último nombre de una ruta), así que no hay forma de pedirle que borre el disco entero. `rm` sin `-r` sigue negándose con una carpeta que tiene algo. Un archivo cuyo nombre empieza con guion se borra dando la ruta: `rm ./-nombre`.
- Lo que no se puede: borrar una carpeta donde hay un proceso parado o un archivo abierto, abrir una carpeta como archivo, reemplazar una carpeta con `mv`, y mudar una carpeta adentro de otra (solo cambia de nombre; así no hay forma de armar un ciclo). `paq` trabaja siempre en la raíz.

### La pantalla y el ratón

- La pantalla es de 320 por 200 puntos, un byte por punto. Cada byte es un color de una paleta fija de 256: los 16 básicos, un cubo de 216 colores y 24 grises.
- La imagen vive en la memoria de la máquina (los últimos 64 KB). Los programas no la tocan directo: le piden al kernel que dibuje, y el kernel recorta todo contra los bordes.
- La pantalla es de un programa por vez: el que la pide primero se la queda hasta que la devuelve o termina. Los demás reciben un error.
- Las letras son propias, de 5 por 7 puntos, dibujadas a mano en `os/lib/font.txt`. Al armar el sistema se convierten en una tabla dentro del kernel.
- El ratón es un dispositivo que informa posición y botones; los programas lo consultan cuando quieren.
- En Pampa: `pantalla(1)` y `pantalla(0)`, `rect(x, y, ancho, alto, color)`, `punto(x, y, color)`, `texto(x, y, color, "hola")` y `raton(r)` con `var r[3];`.

### Las ventanas

- Cada ventana tiene su propia imagen en la memoria del kernel. El programa dibuja ahí y el kernel arma la pantalla: fondo, marcos, títulos y el contenido de cada ventana, de abajo hacia arriba.
- El kernel mira el ratón en cada tic del temporizador. Un clic trae la ventana al frente; en el título la arrastra, en la x la cierra, y en el contenido queda anotado como un evento para el programa.
- Si el usuario cierra una ventana, el kernel la cierra sin esperar al programa: sus próximas llamadas sobre esa ventana devuelven -1 y así se entera.
- Los botones los dibuja y los reconoce el kernel: el programa recibe "apretaron el botón 3", no coordenadas.
- `evento` puede esperar: el proceso queda bloqueado, sin gastar procesador, hasta que haya un clic o le cierren la ventana.
- La pantalla se rearma como mucho una vez cada 8 tics. Si lo único que cambió es el contenido de la ventana de arriba, se copia esa sola.
- Mientras hay ventanas, ningún programa puede pedir la pantalla entera con `pantalla(1)`, y al revés.
- El teclado es de la terminal salvo que una ventana lo pida con `teclas(v, 1)`. Desde ahí las teclas le llegan como eventos, y la shell queda esperando. El marco de la ventana que tiene el teclado es verde. Esc o un clic fuera de ella se lo devuelven a la terminal; un clic en la ventana se lo vuelve a dar. Ctrl+C sigue siendo siempre de la shell.
- Las teclas esperan en el dispositivo hasta que la ventana tenga lugar en su cola: no se pierden aunque se escriba rápido.
- En Pampa: `ventana(ancho, alto, "titulo")`, `vrect`, `vtexto`, `boton`, `evento(v, e, esperar)`, `teclas(v, 1)` y `cerrar_ventana(v)`.

### El editor y el ciclo de trabajo

- `bg editor ARCHIVO` abre un archivo de texto en una ventana (o lo empieza, si no existe). Flechas, Enter, borrar y suprimir; un clic lleva el cursor a esa letra; el botón Guardar graba. Está escrito en Pampa: `os/programs/editor.pampa`.
- El texto entero vive en la memoria del programa. Por eso el límite: 4000 bytes, y líneas de hasta 48 letras, que es lo que entra a lo ancho. Un archivo que no cumple no se abre, para no guardarlo distinto de como estaba.
- Para programar: "Compilar y guardar" en la página deja el programa en el disco y además su fuente como `NOMBRE.pampa`. Ese archivo se puede cambiar adentro con `bg editor NOMBRE.pampa`, y "Abrir del disco" lo trae de vuelta a la página para compilarlo.

### Versiones y paquetes

- `renombrar(viejo, nuevo)` es una llamada al sistema: cambia el nombre de un archivo y, si ya había uno con el nombre nuevo, lo reemplaza, todo en una sola escritura del directorio. Con eso un programa arma un archivo aparte y lo pone en lugar del anterior sin un momento en que no haya ninguno.
- `vc guardar ARCHIVO mensaje` guarda una versión. El historial es otro archivo, `ARCHIVO.vc`: por cada versión un renglón `v NÚMERO BYTES mensaje` y a continuación esos bytes, tal cual. `vc historia`, `vc ver`, `vc dif` y `vc volver` lo leen.
- Para agregar una versión, `vc` escribe el historial entero en `vc.tmp` y recién al final lo renombra. Si se llena el disco o matan al programa, el historial anterior queda intacto (está probado).
- Un paquete es un archivo `NOMBRE.paq`: `paq NOMBRE VERSIÓN`, renglones `necesita OTRO`, y por cada archivo `archivo NOMBRE BYTES` seguido de su contenido. Al armar el sistema se generan tres (`texto`, `juegos`, `manual`) con lo que hay en `os/paquetes/`, y quedan en el disco sin instalar.
- `paq instalar` primero revisa todo sin escribir nada: que el archivo esté sano, que estén instalados los paquetes que necesita, que haya lugar en el disco y en el directorio, y que no vaya a pisar un archivo que no sea suyo. Después anota qué archivos trae (`NOMBRE.inst`) y recién ahí los escribe, así un corte en el medio se arregla con `paq quitar` o instalando de nuevo.
- `paq quitar` se niega si otro paquete instalado lo necesita. Instalar un archivo con una versión más alta actualiza, y borra lo que la versión nueva ya no trae.

### La base de datos

```
bd crear gente nombre edad ciudad
bd agregar gente Ana 31 "Buenos Aires"
bd ver gente donde edad \> 30
bd cambiar gente ciudad = Salta donde nombre = Ana
bd borrar gente donde edad \< 18
bd contar gente
bd tablas
bd tirar gente
```

- Desde el shell, los signos `<` y `>` de una condición van con barra invertida o entre comillas (`\>` o `">"`): sueltos son una redirección. Antes de que el shell tuviera redirección se escribían sin nada; es la única orden publicada que cambió.
- `bd` solo queda esperando órdenes (las mismas, sin el `bd` adelante) hasta `salir`. Ahí una orden puede tener hasta 250 letras. El shell no ejecuta un renglón de más de 62 letras, pero `bd` igual rechaza una orden que llegue justo a ese largo (61 es el máximo desde el shell): viene de cuando el shell cortaba sin avisar, y cortada, un `cambiar` podía perder su `donde`.
- Cada tabla es un archivo de texto, `TABLA.bd`: un renglón con los nombres de las columnas y uno por fila, con los valores separados por tabulador. Se puede mirar con `cat`.
- Las comparaciones son `=`, `!=`, `<`, `>`, `<=` y `>=`. Si los dos valores son números enteros se comparan como números (9 es menor que 31); si no, como texto, letra por letra.
- Agregar, cambiar y borrar arman la tabla nueva en `bd.tmp` y al final la renombran. Si el disco se llena, una fila no entra o matan al programa, la tabla queda como estaba (está probado).
- Una tabla con renglones que no coinciden con sus columnas se informa como dañada y no se toca.

### La red

Tiene tres capas, todas propias:

- **El cable** (`src/net.js`). Cada máquina tiene una placa de red con una dirección del 1 al 254. Un concentrador mira el primer byte de cada trama y la entrega a esa máquina. Para las pruebas puede perder, repetir o dañar tramas.
- **Los paquetes** (kernel). Una trama lleva máquina y puerto de destino y de origen, una suma de control y hasta 240 bytes. El kernel descarta las dañadas y las que van a un puerto que nadie abrió, y guarda hasta 4 por puerto. Un proceso abre un puerto (`red_abrir`), manda (`red_enviar`) y recibe con un plazo en tics (`red_recibir`); mientras espera no gasta CPU. No hay garantía de entrega: eso es de la capa de arriba.
- **El protocolo de páginas** (`servidor` y `navegador`, en Pampa). El navegador manda un pedido con la ruta. El servidor contesta en bloques de 200 bytes numerados y espera el acuse de cada uno antes de mandar el siguiente; si no llega, lo repite. El navegador descarta lo repetido y vuelve a pedir si nadie contesta. Una dirección se escribe `p://2/red.htm` o `2/red.htm`: máquina y archivo.

El navegador entiende un subconjunto de HTML: `title`, `h1` a `h3`, `p`, `br`, `ul`, `ol`, `li`, `div`, `a href` y las entidades `&amp;`, `&lt;`, `&gt;`, `&quot;` y `&nbsp;`. Lo demás se saltea, y lo que hay dentro de `script` y `style` no se muestra. Un archivo que no es HTML se muestra tal cual.

El servidor entrega cualquier archivo del disco de su máquina: una página nueva se hace con `escribir` o con el editor. En la página web, la máquina 2 arranca sola con `bg servidor`, y su disco no se guarda.

### El resumen, el cifrado y la cadena de bloques

Las tres piezas son para ver cómo funcionan estas cosas por dentro. Ninguna sirve para proteger secretos ni dinero reales.

**El resumen H64** (`os/lib/h64.pampa`, `resumen ARCHIVO`). De cualquier cantidad de bytes saca 64 bits, que se muestran como 16 dígitos. Es una esponja: un estado de cuatro palabras de 32 bits al que los bytes entran de a cuatro, y que después de cada tanda se revuelve con sumas, giros y XOR (el mismo tipo de mezcla que usa ChaCha). Al final entra el largo y se revuelve más. Las pruebas miden que cambiar un bit de la entrada cambia cerca de la mitad de los bits del resumen.

**El cifrado** (`cifra cerrar CLAVE ARCHIVO SALIDA`, `cifra abrir CLAVE ARCHIVO SALIDA`):

- De la clave salen, con H64 repetido 65 veces, 16 claves de vuelta y una clave para el sello.
- El cifrador trabaja sobre bloques de 64 bits partidos en dos mitades, con 16 vueltas (una red de Feistel). En cada vuelta una mitad se mezcla con la clave de esa vuelta (suma, giro, multiplicación) y el resultado se combina con la otra.
- El archivo no pasa por el cifrador: se cifra un contador que arranca en un número distinto para cada archivo, y lo que sale se combina con los datos con XOR (modo contador). Por eso el archivo cifrado mide lo mismo más 20 bytes, y cerrar y abrir hacen la misma cuenta.
- Al final va un sello de 8 bytes: el resumen de la clave del sello, el número de arranque y el texto original. Al abrir, si el sello no coincide no se entrega nada: la salida se arma en `cifra.tmp` y solo toma su nombre cuando el sello dio bien.

**La cadena de bloques** (`cadena agregar TEXTO`, `cadena ver`, `cadena revisar`, `cadena traer N`). La cadena es el archivo `cadena.blq`, un renglón por bloque, que se puede mirar con `cat`:

```
INDICE PREVIO TICS NONCE RESUMEN TEXTO
```

- `PREVIO` es el resumen del bloque anterior. `RESUMEN` es el H64 de `INDICE PREVIO TICS TEXTO`, un salto de renglón y los 4 bytes del `NONCE`.
- Minar es probar un `NONCE` atrás de otro hasta que el resumen empiece con 10 bits en cero: en promedio 1024 intentos.
- `cadena revisar` rehace todas las cuentas. Si alguien cambia una letra de un bloque, su resumen ya no corresponde; si además le rehace la prueba de trabajo, el bloque que sigue ya no engancha.
- `cadena traer N` le pide `cadena.blq` a la máquina N (que tiene que estar corriendo `servidor`), la revisa entera sin creerle nada y la adopta solo si vale y tiene más bloques que la propia. Es la regla de la cadena más larga, a mano y entre dos.

Varios programas en Pampa comparten el resumen: un renglón `#usar h64` trae `os/lib/h64.pampa` al armar el sistema. Es cosa del armado, no del lenguaje: el compilador no lo conoce, pero el cuadro para programar de la página también lo entiende (con `h64` y con `motor`).

### El motor de juegos

Un juego necesita cuatro cosas que el sistema no tenía, y cada una es una pieza chica en la máquina y una llamada en el kernel:

- **Dibujos** (`sprite`). El kernel copia a la pantalla un dibujo de hasta 32 por 32 puntos, agrandado de 1 a 4 veces, salteando los puntos de color 0 para que se vea lo de atrás. Si el dibujo se sale de la pantalla lo recorta.
- **Mando** (`mando`). La máquina tiene un registro con los botones apretados en este momento (la terminal solo sabe qué teclas se escribieron, no cuáles siguen apretadas). El mando es de un programa a la vez; mientras lo tiene, las teclas no llegan a la terminal, y Ctrl+C lo corta aunque se haya lanzado con `bg`.
- **Reloj** (`milis`, `dormir`). Un reloj en milisegundos, que en la página es el de verdad: así un juego anda igual en una computadora rápida y en una lenta. `dormir` saca al proceso de la cola hasta su hora, sin gastar procesador. En las pruebas el reloj sale de los ciclos ejecutados, para que den siempre lo mismo.
- **Cuadro retenido** (`presentar`). La placa de video guarda una copia de la pantalla cuando el programa se lo pide y muestra esa copia hasta el pedido siguiente. Sin eso se vería el dibujo a medio hacer: parpadeo.

**El motor** (`os/lib/motor.pampa`) está escrito en Pampa encima de esas llamadas. La pantalla es un mapa de 20 por 12 baldosas de 16 puntos, con una franja de 8 puntos abajo para el marcador; cada baldosa puede frenar o no. Encima se mueven hasta 16 personajes. Los dibujos se escriben como 64 letras (8 filas de 8, un color por letra) y se ven al doble. En cada cuadro el motor repinta solo las baldosas que quedaron debajo de algo que se movió, después todos los personajes, presenta el cuadro, duerme lo que falte para cumplir el ritmo pedido y lee el mando. Si el juego viene atrasado o el reloj saltó (la pestaña estuvo en segundo plano), no intenta recuperar: sigue desde ahí.

**El juego de muestra** (`os/programs/tero.pampa`, unas 200 líneas). Un tero junta huevos en un campo alambrado mientras los zorros lo recorren rebotando; cada cuatro huevos entra un zorro más. Con espacio levanta vuelo un momento: en el aire no lo alcanzan, pero tampoco junta, y después tiene que descansar. Va a 30 cuadros por segundo. Un cuadro del juego dura dos del navegador, en los que la página le da a la máquina unas 300 mil instrucciones: con un zorro el cuadro más caro cuesta unas 51 mil, con los seis (`tero dificil` empieza así) unas 113 mil, y el motor con sus 16 personajes moviéndose a la vez unas 205 mil. En la página el mando son las flechas o WASD, espacio, la x, Enter y Esc, y también unos botones que aparecen debajo de la pantalla mientras hay un juego andando, para jugar sin teclado.

### El hipervisor

`os/hiper.asm` es otro programa de arranque, de unas mil líneas: en una máquina de 12 MB ocupa el primer tramo de 4 MB y le da un tramo a cada uno de sus dos invitados. En cada tramo se carga la misma imagen del kernel que usa la máquina sola, sin cambiarle un byte.

- **El kernel invitado corre en modo usuario** de la máquina real, con `base` en su tramo y `limit` de 4 MB. Cree que está en modo kernel porque el hipervisor le lleva una máquina de mentira: sus registros de control, su modo y si tiene las interrupciones permitidas viven en una tabla del hipervisor, no en el procesador.
- **Trampa y emulación.** Cuando el invitado ejecuta una instrucción privilegiada (`MFC`, `MTC`, `IRET`, `HALT`) el procesador real falla por instrucción ilegal; el hipervisor lee la instrucción, hace lo que habría hecho sobre la máquina de mentira y sigue. Cuando toca un dispositivo (direcciones desde `0xFFFF0000`) falla por memoria, y el hipervisor atiende la lectura o escritura contra el dispositivo virtual de ese invitado.
- **Los procesos del invitado.** Cuando el kernel invitado pasa a uno de sus procesos, el hipervisor arma la ventana real juntando las dos: `base` real = tramo + `base` del invitado, y un `limit` recortado para que no se salga del tramo. Las llamadas al sistema y las fallas de esos procesos caen primero en el hipervisor, que se las pasa al kernel invitado como si vinieran del procesador.
- **Para atrapar la espera** hizo falta un bit nuevo en el procesador (`TW`): con él, un `WFI` en modo usuario es una trampa. Sin eso un invitado ocioso dormiría a la máquina entera. Es el único cambio que se le hizo a P32.
- **Dispositivos.** Cada invitado tiene su consola, su cola de teclas, su temporizador y su mitad del disco (sus sectores se corren al tramo que le toca, con los límites revisados). El teclado, la pantalla y el mando son del invitado que se ve; la tecla 29 (Ctrl+]) pasa al otro. Lo que un invitado escribe mientras no se lo ve se guarda (los últimos 2048 caracteres) y aparece al volver.
- **El reparto.** El temporizador real le da a cada invitado un turno de 20 mil ciclos. Un invitado que espera no gasta turnos; cuando esperan los dos, espera la máquina.
- **Si un invitado se rompe** (su kernel falla o se detiene), el hipervisor avisa cuál, por qué y dónde, y el otro sigue.

Las pruebas (`test/hiper.test.js`) corren el mismo guion de 50 órdenes en la máquina sola y en un invitado y exigen la misma salida letra por letra; después cargan invitados hechos a mano que intentan salirse (ventanas más grandes que su memoria, bases que dan la vuelta a los 32 bits, pedidos de disco y de pantalla fuera de su tramo, basura en lugar de un kernel) y revisan que el vecino y el hipervisor queden intactos.

En la página está en una sección aparte: se enciende a pedido y muestra solo la consola.

### El lenguaje Pampa

```
func fib(n) {
  si (n < 2) { devolver n; }
  devolver fib(n - 1) + fib(n - 2);
}

func principal(args) {
  var i = 0;
  mientras (i < 20) {
    escribir_num(fib(i));
    escribir(" ");
    i = i + 1;
  }
}
```

- Todos los valores son enteros de 32 bits con signo. Un texto entre comillas vale la dirección donde está guardado.
- `var x = 1;` define una variable y `var t[10];` un arreglo de números (`t[i]`). Hay variables globales y locales.
- Control: `si` / `sino`, `mientras`, `romper`, `continuar`, `devolver`. `&&` y `||` no evalúan el lado derecho si no hace falta.
- Funciones que trae el lenguaje: `escribir`, `escribir_num`, `escribir_car`, `leer_tecla`, `por_tuberia`, `byte`, `ponerbyte`, `abrir`, `leer`, `grabar`, `cerrar`, `borrar`, `renombrar`, `entrada_dir`, `disco_libre`, `tics`, `pid`, `ejecutar`, `esperar`, `matar`, `ceder`, `memoria_libre`, `salir`, las de la pantalla: `pantalla`, `rect`, `punto`, `texto`, `raton`, y las de ventanas: `ventana`, `vrect`, `vtexto`, `boton`, `evento`, `teclas`, `cerrar_ventana`.
- El compilador (`src/pampa.js`) tiene tres pasos: separa el texto en símbolos, arma el árbol del programa y genera ensamblador de P32, que pasa por el ensamblador de siempre. Los errores dicen la línea.
- Cada función controla al entrar que quede pila: una recursión sin fin termina con un mensaje en lugar de pisar el programa.

## Límites conocidos

- El compilador de Pampa no corre dentro de PampaOS: un proceso tiene 32 KB y no alcanza. El código que genera no está optimizado, y un programa compilado no puede pasar de 28 KB en el disco ni de 30 KB en memoria, contando sus variables (los arreglos globales sin valor inicial no ocupan lugar en el disco).
- Pampa no revisa los índices de los arreglos ni los punteros: un error ahí lo frena la protección de memoria del kernel, o rompe los datos del propio programa.
- Compilar un programa desde la página reinicia la máquina, porque el kernel tiene que volver a leer el disco. Si hay ventanas abiertas pide confirmar, porque lo que no se guardó se pierde.
- El editor no tiene acentos ni eñes (la letra del sistema tampoco), no corre el texto de costado, y no copia, pega, busca ni deshace. El fuente de un programa se guarda en el disco solo si el nombre tiene hasta 13 caracteres y el texto no lleva acentos, y el editor lo abre solo si además ninguna línea pasa de 48 letras: un programa que se quiera editar adentro hay que escribirlo angosto. La página avisa cuando no se cumple.
- La pantalla del editor se vuelve a dibujar entera con cada tanda de teclas: una tecla sola cuesta cerca de 1,4 millones de instrucciones (medido con un archivo de 3700 bytes), una décima de segundo. Diez teclas seguidas cuestan 2,2 millones, porque se dibuja una vez para todas.

- El disco tiene 128 entradas entre archivos y carpetas de todo el disco (64 si es un disco del formato anterior que no se pudo convertir), y 1 MB en total: las carpetas ordenan pero no agregan lugar, y el sistema ya ocupa cerca de 40 entradas. Hasta 3 carpetas una adentro de otra, nombres de hasta 19 caracteres y rutas de hasta 63. Escribir un archivo lo reemplaza entero.
- La línea del shell tiene 62 letras, así que una ruta larga no entra entera: hay que entrar con `cd`. Antes de las carpetas el shell dejaba crear un archivo con una barra en el nombre (`escribir a/b x`). En un disco guardado, un archivo así ya no se puede leer ni borrar, y sigue ocupando su entrada y sus sectores hasta formatear el disco.
- Si se borra un programa del sistema y se crea una carpeta con su nombre, al arrancar la carpeta se queda y ese programa falta hasta que se le cambie el nombre a la carpeta.
- Con carpetas están probados el shell, `ls`, `cat`, `cp`, `rm`, `mv`, `mkdir`, `escribir`, `wc`, `guardar` y `paq`. El editor, `vc`, `bd` y el resto le pasan el nombre al kernel tal cual, así que deberían andar adentro de una carpeta, pero no tienen pruebas con carpetas, y sus límites de largo de nombre siguen siendo los de antes.
- Hasta 8 archivos abiertos a la vez entre todos los procesos, y programas de hasta 28 KB.
- `vc` lleva el historial de un archivo por vez, con nombre de hasta 16 letras, y guarda cada versión entera: el historial ocupa la suma de todas. Agregar una versión copia el historial completo, así que tarda más cuanto más largo es.
- `vc dif` compara renglón contra renglón en la misma posición. Un renglón agregado en el medio hace que todos los que siguen figuren como cambiados. Mira hasta 79 letras por renglón, y no distingue si al final falta el salto de línea: sirve para texto. `vc guardar`, en cambio, compara byte por byte.
- `paq` solo instala paquetes que ya están en el disco: no hay red de donde bajarlos. No instala solo las dependencias (dice cuál falta), y las versiones son un número entero.
- `bd` no tiene índices: cada consulta lee la tabla entera, y cada cambio la escribe entera de nuevo (agregar una fila a una tabla de 2000 también). Las tablas tienen de 1 a 8 columnas, nombre de hasta 16 letras y filas de hasta 250 letras; los valores no pueden llevar tabuladores ni saltos de línea, y un valor entre comillas no puede llevar comillas. No hay tipos: una columna puede mezclar números y textos, y un texto comparado con un número se compara como texto. Un número de más de 9 cifras también se compara como texto. `cambiar` sin `donde` cambia todas las filas, sin pedir confirmación. Una sola condición por orden, sin ordenar ni unir tablas.
- Un solo `bd` puede estar guardando a la vez, porque todos usan `bd.tmp`: al segundo se le rechaza el cambio con el mensaje de "no se pudo guardar" y ninguna de las dos tablas se daña (está probado), pero hay que repetir la orden.
- La red existe solo entre las máquinas P32 de una misma pestaña: no hay Internet, ni TCP/IP, ni HTTP, ni nombres de máquina. Un sitio estático no puede abrir puertos reales.
- Un proceso tiene un solo puerto, y entre todos hay 8. Cada puerto guarda hasta 4 paquetes sin leer; los que llegan de más se pierden.
- El servidor atiende un pedido por vez: mientras tanto los otros navegadores esperan y vuelven a pedir. Entrega todos los archivos del disco, también los programas, y no hay forma de limitarlo. Manda de a un bloque por acuse, así que una página de 8000 bytes son 41 idas y vueltas.
- El navegador muestra páginas de hasta 8000 bytes y hasta 20 enlaces por página, con direcciones de hasta 43 letras. No tiene imágenes, estilos, formularios ni guiones, y corre en la terminal, no en una ventana. Nada va cifrado.
- La máquina 2 de la página no tiene teclado ni pantalla gráfica: solo se ve su consola, y se le puede pedir lo que haya en su disco de arranque.
- El resumen H64 tiene 64 bits: dos entradas distintas con el mismo resumen se encuentran probando unos miles de millones, algo que una computadora común hace en horas. Nadie lo analizó, y el cifrador tampoco.
- `cifra` no tiene de dónde sacar azar: el número de arranque sale de la clave, del texto y de los tics. El mismo archivo con la misma clave, cifrado en el mismo tic después de arrancar, da exactamente lo mismo. La clave es una palabra de hasta 24 letras sin espacios y queda a la vista en la terminal. Probar una clave cuesta poco (65 resúmenes), así que una clave corta se adivina.
- `cifra` lee el archivo dos veces y no avisa si la salida ya existía: la reemplaza.
- La cadena no tiene firmas: cualquiera con acceso al disco puede agregar bloques o rehacer la cadena entera con sus pruebas de trabajo en segundos, y `cadena revisar` la va a dar por buena. Lo que descubre son los cambios que no rehacen todo lo que sigue.
- `cadena traer` cambia la cadena propia por la ajena entera si es más larga, aunque no compartan ni el primer bloque: los bloques propios que no estén en la otra se pierden. Nadie avisa a nadie: hay que pedirla a mano, y la otra máquina tiene que estar sirviendo.
- Un bloque lleva un texto de hasta 46 letras desde la terminal. Agregar un bloque copia la cadena entera, como todo cambio de archivo en PFS.
- Si se cierra la página mientras un programa está escribiendo un archivo, ese archivo puede quedar incompleto.
- Dos pestañas abiertas a la vez comparten el mismo disco guardado: queda lo de la última que guardó.
- El emulador rinde entre 14 y 16 millones de instrucciones por segundo (medido en Node y en el navegador). Pintar la pantalla entera con un rectángulo lleva menos de medio millón de instrucciones.
- El motor de juegos no tiene sonido (la máquina tampoco), ni mapas más grandes que la pantalla, ni animación por cuadros, ni gravedad. Los personajes miden siempre 16 por 16 y chocan con un cuerpo de 12 por 12. Si un personaje se mueve más de 12 puntos por cuadro puede atravesar una baldosa.
- El motor no nota si se cambian los puntos de un dibujo que ya está en pantalla: para cambiar la figura de un personaje hay que apuntarlo a otro dibujo (`p_dib`).
- Un juego va, como mucho, a los cuadros por segundo de la página (60 por lo común), y su ritmo se redondea a esos cuadros. Con la pestaña en segundo plano el navegador casi la detiene, y el juego con ella.
- Mientras un programa tiene el mando no se puede escribir en la terminal: hay que salir del juego (Esc) o cortarlo (Ctrl+C). Si un programa pide el mando y no mira nunca el botón de salir, solo queda Ctrl+C.
- El mando se mira una vez por cuadro: un toque más corto que un cuadro (33 ms a 30 por segundo) se puede perder.
- Empezar otra partida de `tero` rearma el campo entero y cuesta unas 600 mil instrucciones: se nota como un tirón de cuatro cuadros del navegador.
- `tero` no guarda el mejor puntaje, y los botones en pantalla se probaron con toques simulados, no en un teléfono de verdad.
- Hasta 8 procesos a la vez, de 32 KB cada uno.
- Hasta 6 ventanas, de 24x8 a 300x170 puntos, con hasta 8 botones cada una. No cambian de tamaño. El teclado es de una sola ventana por vez, o de la terminal. Si llegan más de 8 clics sin que el programa los lea, los últimos se pierden.
- Un programa con ventana ocupa la terminal salvo que se lo ejecute con `bg`.
- Rearmar la pantalla entera con seis ventanas del tamaño máximo, como quedan al abrirse, cuesta unas 300 mil instrucciones (medido en las pruebas; con todas a la vista entera es más). Arrastrar una se ve a saltos de 8 tics.
- Mientras el kernel rearma la pantalla no cuenta tics, así que `tics()` atrasa un poco cuando se arrastran ventanas.
- El título de una ventana tiene hasta 19 caracteres; con uno más largo, `ventana` devuelve -1. Un botón tiene que entrar entero en su ventana y medir al menos 8 por 9.
- `pantalla(1)` es para un solo programa por vez. `texto` dibuja hasta 63 caracteres por llamada. No hay imágenes ni líneas en diagonal: solo rectángulos, puntos y texto.
- El ratón se consulta, no avisa: un programa gráfico tiene que preguntar en un ciclo.
- El hipervisor tiene dos invitados fijos, de 4 MB y 1 MB de disco cada uno: no se crean, apagan ni reinician en marcha, y un invitado detenido queda así hasta reiniciar la máquina. Los invitados no tienen placa de red.
- Adentro de un invitado todo va más lento, y cuánto depende de cuántas veces entra a su kernel, porque cada entrada son unas diez trampas al hipervisor (unas 140 instrucciones cada una). Medido en las pruebas: calcular (`fib`) tarda 1,5 veces, arrancar y `hola` unas 2,5, y `ls`, que escribe letra por letra, 16 veces. `tero` mantiene sus 30 cuadros por segundo.
- Con los dos invitados ocupados, a cada uno le pasan los tics más despacio: su temporizador solo avanza en sus turnos.
- De lo que un invitado escribe sin que se lo vea se guardan los últimos 2048 caracteres. De la pantalla gráfica no se guarda nada: al volver se ve desde el cuadro siguiente que presente.
- Un hipervisor no puede correr adentro de otro: el invitado no ve el bit `TW`.
- En la página, la máquina del hipervisor no tiene pantalla gráfica ni guarda sus discos.
- Una tubería une hasta cuatro programas del disco, y `<` y `>` cuentan como uno cada uno. Los comandos internos de la shell (`ps`, `ayuda`, `mem`…) y `bg` no pueden ir en una ni redirigirse.
- La redirección es para texto y pasa por una tubería; no hay forma de redirigir los errores aparte. Si el programa no escribe nada, el archivo queda vacío (con `>`) o como estaba (con `>>`). Leer y escribir el mismo archivo (`cat f > f`, `cat f >> f`) no lo rompe ni lo hace crecer sin fin, porque un archivo no se puede leer y escribir a la vez: según cuál de los dos lo abra primero, queda con su contenido (una o dos veces) o se avisa que no se pudo.
- Un archivo que alguien tiene abierto para escribir no se puede abrir para leer, y `cat` dice entonces "no existe ese archivo", que no es exacto. Si el disco se llena mientras se agrega, queda lo que había más lo que llegó a entrar en el último sector.
- Las variables no se expanden entre comillas (en otros shells sí, entre comillas dobles). Los renglones de un guion tienen el mismo tope de 62 letras: el que se pasa se saltea con un aviso. Cada guion que espera a otro tiene su archivo abierto, y el sistema entero tiene 8 lugares para archivos abiertos: con 4 guiones anidados quedan 4 para los programas, y si no queda ninguno `correr` dice que el archivo no existe. `correr` no va en una tubería ni con `<` o `>`. `si`, `sino`, `mientras` y `fin` van solo en un guion, no escritos en el teclado. Un bloque mal armado (un `fin` de más o de menos, un `sino` suelto) corta el guion con un aviso. Un guion escrito con el editor de PampaOS tiene además el tope del editor, 48 letras por renglón.
- Una línea escrita en el teclado que pasa de 62 letras ya no se corta en silencio: lo que no entra no se muestra, y al dar Enter el shell avisa y no la ejecuta (borrando hasta que entre, sí).
- Cualquier barra en la orden arma una tubería: no hay comillas, así que `escribir nota a | b` no guarda ese texto. `cat x | guardar x`, sobre el mismo archivo, se rechaza y el archivo queda como estaba.
- Por una tubería va todo lo que el programa escribe, también sus mensajes de error (no hay una salida aparte para errores). Lo que escribe el kernel (el aviso de una falla, `^C`) va siempre a la consola.
- Un programa de pantalla o con ventana no tiene sentido en una tubería: lo que dibuja no pasa por ella.
- La consola solo maneja ASCII.
- Con la pestaña del navegador oculta, la máquina queda en pausa.
