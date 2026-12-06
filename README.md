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

Archivos: `ls`, `escribir nota hola mundo`, `cat nota`, `cp nota copia`, `rm nota`, `df`. Lo que guardes sigue ahí al recargar la página: el disco se guarda en tu navegador.

Programas escritos en Pampa, el lenguaje propio: `fib`, `wc nota`, `adivina`. Debajo de la terminal hay un cuadro para escribir un programa, compilarlo y ejecutarlo.

Ventanas: `bg contador` y `bg reloj` abren cada uno una ventana; se arrastran por el título, un clic las trae al frente y la x las cierra.

Pantalla gráfica: `dibujo` enciende la pantalla de 320 por 200 y deja pintar con el ratón (botón derecho para salir).

Como es un sitio estático, se puede publicar tal cual en cualquier hosting (GitHub Pages, Hostinger, etc.).

## Qué hay hoy

| Pieza | Estado | Dónde | Notas |
|---|---|---|---|
| Emulador de CPU | Hecho | `src/cpu.js`, `src/isa.js` | 32 bits, 16 registros, 42 instrucciones, modo kernel y usuario, interrupciones, protección de memoria por base y límite |
| Ensamblador | Hecho | `src/asm.js` | Dos pasadas, etiquetas, expresiones, directivas de datos, errores con número de línea |
| Kernel en ensamblador | Hecho | `os/kernel.asm` | Arranque, trampas, 31 llamadas al sistema, manejo de fallas, carga de programas desde el disco, dibujo de rectángulos y de texto con letra propia |
| Planificador de procesos | Hecho | `os/kernel.asm` (`schedule`) | Round-robin con desalojo por temporizador, proceso idle, bloqueo por teclado y por espera |
| Asignador de memoria | Hecho | `os/kernel.asm` (`kmalloc`, `kfree`) | First-fit con lista de libres ordenada y fusión de bloques contiguos |
| Shell | En parte | `os/programs/sh.asm` | Comandos internos, programas con argumentos en primer y segundo plano. Falta: tuberías, redirección, variables, guiones |
| Máquina virtual | En parte | `src/cpu.js` | CPU, 4 MB de memoria, consola, teclado, temporizador, disco de 1 MB, pantalla de 320x200 con 256 colores y ratón. Falta: red, sonido |
| Sistema de archivos | En parte | `os/kernel.asm`, `src/pfs.js` | PFS: archivos con nombre en un disco persistente; abrir, leer, escribir, borrar, listar. Falta: carpetas, agregar al final de un archivo, permisos, fechas |
| Lenguaje y compilador | En parte | `src/pampa.js` | Pampa: enteros, variables, arreglos, funciones con recursión, `si`/`mientras`, textos y llamadas al sistema. Genera código P32. El compilador corre en el navegador o en Node, no dentro de PampaOS. Falta: estructuras, tipos, varios archivos, optimización |
| Gestor de ventanas | En parte | `os/kernel.asm` (`wm_*`) | Hasta 6 ventanas con marco y título, cada una con su propia superficie. Se arrastran, un clic las trae al frente y se cierran con su botón. Una ventana puede pedir el teclado. Falta: cambiar de tamaño, minimizar, puntero propio |
| Kit de interfaz | En parte | `os/kernel.asm` (`sys_wbutton`, `sys_wevent`) | Botones, texto y eventos de clic y de teclado, usables desde Pampa. Falta: cuadros de texto, listas, menús, que el botón se vea apretado |
| Editor de texto | En parte | `os/programs/editor.pampa` | Con ventana, escrito en Pampa: abre, edita con cursor y flechas, guarda. Falta: archivos de más de 4000 bytes, líneas de más de 48 letras, acentos, copiar y pegar, buscar, deshacer |
| IDE | En parte | `web/main.js`, `os/programs/editor.pampa` | El fuente se edita adentro de PampaOS y la página lo abre del disco y lo compila. El compilador sigue corriendo afuera, compilar reinicia la máquina, y el editor solo abre fuentes con líneas de hasta 48 letras. Falta: compilar adentro, ver los errores en el editor, depurador |
| Control de versiones | En parte | `os/programs/vc.pampa` | `vc`, escrito en Pampa: guarda versiones de un archivo con un mensaje, las lista, las muestra, compara y vuelve a una anterior. Falta: varios archivos en un mismo cambio, ramas, fusiones, guardar solo las diferencias, compartir entre máquinas |
| Gestor de paquetes | En parte | `os/programs/paq.pampa`, `src/paq.js` | `paq`, escrito en Pampa: instala, actualiza y quita paquetes con dependencias, sin pisar archivos ajenos. Los paquetes vienen en el disco. Falta: traerlos de un repositorio (no hay red todavía), firmas, rangos de versiones, instalar solo las dependencias que falten |
| Base de datos | Pendiente | | |
| Protocolo de red, servidor web y navegador | Pendiente | | Van a funcionar dentro de una red simulada entre máquinas P32; un sitio estático no puede abrir puertos reales |
| Cifrado y blockchain | Pendiente | | Van a ser educativos: no sirven para proteger secretos ni dinero reales |
| Motor de videojuegos | Pendiente | | |
| Hipervisor | Pendiente | | Varias máquinas P32 invitadas dentro de una anfitriona |

Una pieza figura como hecha solo si funciona de verdad y tiene pruebas en `test/`.

## Cómo está armado

```
src/isa.js       conjunto de instrucciones de P32 (lo comparten emulador y ensamblador)
src/cpu.js       emulador
src/asm.js       ensamblador
src/pfs.js       el sistema de archivos visto desde afuera: crea el disco e instala los programas
src/pampa.js     compilador del lenguaje Pampa a ensamblador de P32
src/paq.js       arma los archivos de paquete (.paq)
src/video.js     paleta de colores y paso de la pantalla de la máquina a la página
src/build.js     ensambla el kernel, compila y ensambla los programas, y arma el disco
os/kernel.asm    kernel
os/lib/          números de llamadas al sistema, rutinas comunes de los programas y dibujos de las letras (font.txt)
os/programs/     shell, utilidades y ejemplos, en ensamblador (.asm) y en Pampa (.pampa)
os/paquetes/     lo que traen los paquetes que vienen en el disco
web/, index.html página con la terminal y el panel de la máquina
test/            pruebas (node --test)
```

### El procesador P32

- 16 registros de 32 bits (`r0` a `r15`; `r14` es el puntero de pila).
- Instrucciones de una palabra, con una segunda palabra cuando llevan un inmediato o una dirección.
- Dos modos. En modo usuario toda dirección se suma a `base` y se compara con `limit`: un proceso ve su memoria desde 0 y no puede salir de ella. Las instrucciones que tocan registros de control son privilegiadas.
- Trampas por llamada al sistema, temporizador, teclado y fallas (instrucción ilegal, memoria, división por cero).
- Dispositivos mapeados en memoria a partir de `0xFFFF0000`, solo accesibles desde el kernel.

### El kernel

- Cada proceso recibe 16 KB propios, pedidos al asignador del kernel y puestos en cero antes de usarse.
- El temporizador interrumpe cada 20.000 ciclos y el planificador pasa al siguiente proceso listo.
- Una llamada que no puede completarse (leer una tecla, esperar a otro proceso) bloquea al proceso y se repite cuando lo despiertan.
- Si un proceso comete una falla, el kernel lo termina, avisa por consola y el resto sigue andando.
- El kernel corre con interrupciones apagadas; una falla dentro del kernel detiene la máquina con un mensaje.

### El disco y el sistema de archivos PFS

- El disco es un dispositivo de la máquina: el kernel le pide leer o escribir un sector de 512 bytes por vez.
- Sector 0: superbloque. Sectores 1 a 16: tabla de asignación, que encadena los sectores de cada archivo. Sectores 17 a 20: directorio de 64 entradas (nombre de hasta 19 caracteres, tamaño, primer sector). El resto son datos.
- El kernel ya no lleva los programas adentro: `sh`, `ls` y los demás son archivos del disco y se cargan de ahí al ejecutarlos.
- Al terminar un proceso, el kernel cierra los archivos que haya dejado abiertos. Un archivo abierto no se puede borrar ni reemplazar.
- La página guarda el disco en el navegador (IndexedDB) y reinstala los programas del sistema en cada arranque.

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
- Funciones que trae el lenguaje: `escribir`, `escribir_num`, `escribir_car`, `leer_tecla`, `byte`, `ponerbyte`, `abrir`, `leer`, `grabar`, `cerrar`, `borrar`, `renombrar`, `entrada_dir`, `disco_libre`, `tics`, `pid`, `ejecutar`, `esperar`, `matar`, `ceder`, `memoria_libre`, `salir`, las de la pantalla: `pantalla`, `rect`, `punto`, `texto`, `raton`, y las de ventanas: `ventana`, `vrect`, `vtexto`, `boton`, `evento`, `teclas`, `cerrar_ventana`.
- El compilador (`src/pampa.js`) tiene tres pasos: separa el texto en símbolos, arma el árbol del programa y genera ensamblador de P32, que pasa por el ensamblador de siempre. Los errores dicen la línea.
- Cada función controla al entrar que quede pila: una recursión sin fin termina con un mensaje en lugar de pisar el programa.

## Límites conocidos

- El compilador de Pampa no corre dentro de PampaOS: un proceso tiene 16 KB y no alcanza. El código que genera no está optimizado, y un programa compilado no puede pasar de 14 KB, contando sus variables (los arreglos globales sin valor inicial no ocupan lugar en el disco).
- Pampa no revisa los índices de los arreglos ni los punteros: un error ahí lo frena la protección de memoria del kernel, o rompe los datos del propio programa.
- Compilar un programa desde la página reinicia la máquina, porque el kernel tiene que volver a leer el disco. Si hay ventanas abiertas pide confirmar, porque lo que no se guardó se pierde.
- El editor no tiene acentos ni eñes (la letra del sistema tampoco), no corre el texto de costado, y no copia, pega, busca ni deshace. El fuente de un programa se guarda en el disco solo si el nombre tiene hasta 13 caracteres y el texto no lleva acentos, y el editor lo abre solo si además ninguna línea pasa de 48 letras: un programa que se quiera editar adentro hay que escribirlo angosto. La página avisa cuando no se cumple.
- La pantalla del editor se vuelve a dibujar entera con cada tanda de teclas: una tecla sola cuesta cerca de 1,4 millones de instrucciones (medido con un archivo de 3700 bytes), una décima de segundo. Diez teclas seguidas cuestan 2,2 millones, porque se dibuja una vez para todas.

- El sistema de archivos es plano (sin carpetas), con hasta 64 archivos y 1 MB en total. Escribir un archivo lo reemplaza entero.
- Hasta 8 archivos abiertos a la vez entre todos los procesos, y programas de hasta 14 KB.
- `vc` lleva el historial de un archivo por vez, con nombre de hasta 16 letras, y guarda cada versión entera: el historial ocupa la suma de todas. Agregar una versión copia el historial completo, así que tarda más cuanto más largo es.
- `vc dif` compara renglón contra renglón en la misma posición. Un renglón agregado en el medio hace que todos los que siguen figuren como cambiados. Mira hasta 79 letras por renglón, y no distingue si al final falta el salto de línea: sirve para texto. `vc guardar`, en cambio, compara byte por byte.
- `paq` solo instala paquetes que ya están en el disco: no hay red de donde bajarlos. No instala solo las dependencias (dice cuál falta), y las versiones son un número entero.
- `vc` y `paq` ocupan 13 KB cada uno, de los 14 que puede ocupar un programa: queda poco lugar para agregarles funciones.
- Si se cierra la página mientras un programa está escribiendo un archivo, ese archivo puede quedar incompleto.
- Dos pestañas abiertas a la vez comparten el mismo disco guardado: queda lo de la última que guardó.
- El emulador rinde entre 14 y 16 millones de instrucciones por segundo (medido en Node y en el navegador). Pintar la pantalla entera con un rectángulo lleva menos de medio millón de instrucciones.
- Hasta 8 procesos a la vez, de 16 KB cada uno.
- Hasta 6 ventanas, de 24x8 a 300x170 puntos, con hasta 8 botones cada una. No cambian de tamaño. El teclado es de una sola ventana por vez, o de la terminal. Si llegan más de 8 clics sin que el programa los lea, los últimos se pierden.
- Un programa con ventana ocupa la terminal salvo que se lo ejecute con `bg`.
- Rearmar la pantalla entera con seis ventanas del tamaño máximo, como quedan al abrirse, cuesta unas 300 mil instrucciones (medido en las pruebas; con todas a la vista entera es más). Arrastrar una se ve a saltos de 8 tics.
- Mientras el kernel rearma la pantalla no cuenta tics, así que `tics()` atrasa un poco cuando se arrastran ventanas.
- El título de una ventana tiene hasta 19 caracteres; con uno más largo, `ventana` devuelve -1. Un botón tiene que entrar entero en su ventana y medir al menos 8 por 9.
- `pantalla(1)` es para un solo programa por vez. `texto` dibuja hasta 63 caracteres por llamada. No hay imágenes ni líneas en diagonal: solo rectángulos, puntos y texto.
- El ratón se consulta, no avisa: un programa gráfico tiene que preguntar en un ciclo.
- La consola solo maneja ASCII.
- Con la pestaña del navegador oculta, la máquina queda en pausa.
