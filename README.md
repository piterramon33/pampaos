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

Pantalla gráfica: `dibujo` enciende la pantalla de 320 por 200 y deja pintar con el ratón (botón derecho para salir).

Como es un sitio estático, se puede publicar tal cual en cualquier hosting (GitHub Pages, Hostinger, etc.).

## Qué hay hoy

| Pieza | Estado | Dónde | Notas |
|---|---|---|---|
| Emulador de CPU | Hecho | `src/cpu.js`, `src/isa.js` | 32 bits, 16 registros, 42 instrucciones, modo kernel y usuario, interrupciones, protección de memoria por base y límite |
| Ensamblador | Hecho | `src/asm.js` | Dos pasadas, etiquetas, expresiones, directivas de datos, errores con número de línea |
| Kernel en ensamblador | Hecho | `os/kernel.asm` | Arranque, trampas, 23 llamadas al sistema, manejo de fallas, carga de programas desde el disco, dibujo de rectángulos y de texto con letra propia |
| Planificador de procesos | Hecho | `os/kernel.asm` (`schedule`) | Round-robin con desalojo por temporizador, proceso idle, bloqueo por teclado y por espera |
| Asignador de memoria | Hecho | `os/kernel.asm` (`kmalloc`, `kfree`) | First-fit con lista de libres ordenada y fusión de bloques contiguos |
| Shell | En parte | `os/programs/sh.asm` | Comandos internos, programas con argumentos en primer y segundo plano. Falta: tuberías, redirección, variables, guiones |
| Máquina virtual | En parte | `src/cpu.js` | CPU, 4 MB de memoria, consola, teclado, temporizador, disco de 1 MB, pantalla de 320x200 con 256 colores y ratón. Falta: red, sonido |
| Sistema de archivos | En parte | `os/kernel.asm`, `src/pfs.js` | PFS: archivos con nombre en un disco persistente; abrir, leer, escribir, borrar, listar. Falta: carpetas, agregar al final de un archivo, permisos, fechas |
| Lenguaje y compilador | En parte | `src/pampa.js` | Pampa: enteros, variables, arreglos, funciones con recursión, `si`/`mientras`, textos y llamadas al sistema. Genera código P32. El compilador corre en el navegador o en Node, no dentro de PampaOS. Falta: estructuras, tipos, varios archivos, optimización |
| Gestor de ventanas y kit de interfaz | Pendiente | | Lo que sigue. Hoy la pantalla es de un solo programa por vez |
| Editor de texto e IDE | Pendiente | | |
| Control de versiones | Pendiente | | |
| Gestor de paquetes | Pendiente | | |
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
src/video.js     paleta de colores y paso de la pantalla de la máquina a la página
src/build.js     ensambla el kernel, compila y ensambla los programas, y arma el disco
os/kernel.asm    kernel
os/lib/          números de llamadas al sistema, rutinas comunes de los programas y dibujos de las letras (font.txt)
os/programs/     shell, utilidades y ejemplos, en ensamblador (.asm) y en Pampa (.pampa)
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
- Funciones que trae el lenguaje: `escribir`, `escribir_num`, `escribir_car`, `leer_tecla`, `byte`, `ponerbyte`, `abrir`, `leer`, `grabar`, `cerrar`, `borrar`, `entrada_dir`, `disco_libre`, `tics`, `pid`, `ejecutar`, `esperar`, `matar`, `ceder`, `memoria_libre`, `salir`, y las de la pantalla: `pantalla`, `rect`, `punto`, `texto`, `raton`.
- El compilador (`src/pampa.js`) tiene tres pasos: separa el texto en símbolos, arma el árbol del programa y genera ensamblador de P32, que pasa por el ensamblador de siempre. Los errores dicen la línea.
- Cada función controla al entrar que quede pila: una recursión sin fin termina con un mensaje en lugar de pisar el programa.

## Límites conocidos

- El compilador de Pampa no corre dentro de PampaOS: un proceso tiene 16 KB y no alcanza. El código que genera no está optimizado, y un programa compilado no puede pasar de 12 KB.
- Pampa no revisa los índices de los arreglos ni los punteros: un error ahí lo frena la protección de memoria del kernel, o rompe los datos del propio programa.
- Compilar un programa desde la página reinicia la máquina, porque el kernel tiene que volver a leer el disco.

- El sistema de archivos es plano (sin carpetas), con hasta 64 archivos y 1 MB en total. Escribir un archivo lo reemplaza entero.
- Hasta 8 archivos abiertos a la vez entre todos los procesos, y programas de hasta 12 KB.
- Si se cierra la página mientras un programa está escribiendo un archivo, ese archivo puede quedar incompleto.
- Dos pestañas abiertas a la vez comparten el mismo disco guardado: queda lo de la última que guardó.
- El emulador rinde entre 14 y 16 millones de instrucciones por segundo (medido en Node y en el navegador). Pintar la pantalla entera con un rectángulo lleva menos de medio millón de instrucciones.
- Hasta 8 procesos a la vez, de 16 KB cada uno.
- La pantalla no tiene ventanas todavía: la usa un solo programa por vez. `texto` dibuja hasta 63 caracteres por llamada. No hay imágenes ni líneas en diagonal: solo rectángulos, puntos y texto.
- El ratón se consulta, no avisa: un programa gráfico tiene que preguntar en un ciclo.
- La consola solo maneja ASCII.
- Con la pestaña del navegador oculta, la máquina queda en pausa.
