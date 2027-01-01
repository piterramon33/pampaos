; Números de llamada al sistema de PampaOS.
; El número va en r0, los argumentos en r1 y r2, y el resultado vuelve en r0.
.equ SYS_EXIT, 0      ; termina el proceso
.equ SYS_PUTC, 1      ; r1 = carácter a mostrar
.equ SYS_GETC, 2      ; devuelve una tecla (espera si no hay)
.equ SYS_YIELD, 3     ; cede el procesador
.equ SYS_GETPID, 4    ; devuelve el identificador del proceso
.equ SYS_SPAWN, 5     ; r1 = nombre del programa; devuelve el pid o -1
.equ SYS_PUTS, 6      ; r1 = texto terminado en 0
.equ SYS_WAIT, 7      ; r1 = pid; espera a que termine un proceso que uno lanzo (si ya termino, o en ese numero hay otro, vuelve enseguida)
.equ SYS_KILL, 8      ; r1 = pid; devuelve 0 o -1
.equ SYS_PS, 9        ; muestra la tabla de procesos
.equ SYS_MEMFREE, 10  ; devuelve los bytes libres del montículo del kernel
.equ SYS_TICKS, 11    ; devuelve los tics del temporizador desde el arranque

; Archivos. Los nombres tienen hasta 19 caracteres; el tercer argumento va en r3.
.equ SYS_OPEN, 12     ; r1 = nombre, r2 = modo (0 leer, 1 escribir desde cero, 2 agregar al final, 3 cambiar: leer y escribir sobre lo que hay; 1 y 2 lo crean si no esta); devuelve un descriptor o -1.
                      ; Falla si se quiere escribir uno que alguien tiene abierto o que es de solo lectura (SYS_PROTECT), o leer uno que alguien esta escribiendo
.equ SYS_READ, 13     ; r1 = descriptor, r2 = bufer, r3 = bytes; devuelve los leidos (0 = fin) o -1
.equ SYS_WRITE, 14    ; r1 = descriptor, r2 = bufer, r3 = bytes; devuelve los escritos (menos = disco lleno) o -1
.equ SYS_CLOSE, 15    ; r1 = descriptor
.equ SYS_SEEK, 47     ; r1 = descriptor (abierto en modo 0 o 3), r2 = posicion de 0 al tamano, o -1 para el final; devuelve donde quedo, o -1.
                      ; En modo 3 puede pasar del final (hasta el tamano del disco): lo que se escriba ahi deja un hueco, que se lee como ceros y no ocupa sectores
.equ SYS_TRUNC, 48    ; r1 = descriptor (abierto en modo 3), r2 = tamano nuevo, de 0 al que tiene: el archivo queda de ese largo
                      ; y lo que sobra vuelve al disco; devuelve el tamano, o -1. Si la posicion quedaba mas alla, pasa al final
.equ SYS_UNLINK, 16   ; r1 = nombre; devuelve 0 o -1
.equ SYS_READDIR, 17  ; r1 = indice, r2 = bufer de 24 bytes (nombre[20], tamano); 1 un archivo de la carpeta actual, 2 una carpeta,
                      ; 3 en uso en otra carpeta, 0 vacia, -1 no hay mas
.equ SYS_DISKFREE, 18 ; devuelve los sectores libres (de 512 bytes)
.equ SYS_PROTECT, 50  ; r1 = nombre de un archivo, r2 = 1 lo deja de solo lectura, 0 le saca la marca, -1 solo pregunta; devuelve
                      ; como quedo (1 o 0), o -1. Uno de solo lectura se lee y se ejecuta, pero no se abre para escribir (modos 1, 2 y 3),
                      ; ni se borra, ni se renombra, ni lo reemplaza otro. No se marca uno que alguien esta escribiendo, ni una carpeta
.equ SYS_RENAME, 30   ; r1 = nombre actual, r2 = nombre nuevo (si existe, lo reemplaza); devuelve 0 o -1

; Pantalla de 320x200 y raton. En estas llamadas r1 apunta a una lista de
; numeros de 32 bits en la memoria del programa.
.equ SYS_GFX, 19      ; r1 = 1 pide la pantalla y la enciende, 0 la devuelve; 0 o -1 si la tiene otro
.equ SYS_RECT, 20     ; r1 -> x, y, ancho, alto, color: pinta un rectangulo (recortado a la pantalla)
.equ SYS_TEXT, 21     ; r1 -> x, y, color, texto: escribe hasta 63 caracteres con la letra del sistema (6x8)
.equ SYS_MOUSE, 22    ; r1 -> lugar para 3 numeros: x, y, botones (bit 0 izquierdo, bit 1 derecho)

; Ventanas. Mientras hay alguna abierta, SYS_GFX no presta la pantalla entera
; (y al reves). Si el usuario cierra una ventana, las llamadas sobre ella
; devuelven -1.
.equ SYS_WOPEN, 23    ; r1 -> ancho (24 a 300), alto (8 a 170), titulo: abre una ventana; devuelve su numero o -1
.equ SYS_WCLOSE, 24   ; r1 = ventana
.equ SYS_WRECT, 25    ; r1 -> ventana, x, y, ancho, alto, color
.equ SYS_WTEXT, 26    ; r1 -> ventana, x, y, color, texto
.equ SYS_WBUTTON, 27  ; r1 -> ventana, x, y, ancho, alto, texto, numero: agrega un boton (hasta 8)
.equ SYS_WEVENT, 28   ; r1 = ventana, r2 -> 3 numeros (tipo, a, b), r3 = 1 para esperar; devuelve el tipo:
                      ; 1 clic en (a, b), 2 boton numero a, 3 tecla a, 0 nada todavia, -1 la ventana ya no existe

.equ SYS_WKEYS, 29    ; r1 = ventana, r2 = 1 pide el teclado, 0 lo deja. Las teclas llegan como evento 3 (a = tecla):
                      ; 8 borrar, 9 Tab, 10 Enter, 17 a 20 flechas (izquierda, derecha, arriba, abajo), 127 suprimir

; SYS_SPAWN acepta en r2 un texto de argumentos (hasta 63 caracteres) o 0.
; Todo programa arranca con r1 apuntando a sus argumentos.

; Red. Un destino o un origen es maquina * 256 + puerto. Un proceso tiene un solo puerto.
.equ SYS_NOPEN, 31    ; r1 = puerto de 1 a 127, o 0 para que el kernel elija uno (128 a 254); devuelve maquina * 256 + puerto, o -1
.equ SYS_NSEND, 32    ; r1 = destino, r2 = datos, r3 = cuantos (0 a 240); 0, o -1. No avisa si el paquete se pierde
.equ SYS_NRECV, 33    ; r1 = bufer, r2 = lugar, r3 = tics que espera (0 no espera); devuelve los bytes, o -1 si no llego nada
.equ SYS_NSRC, 34     ; devuelve de donde vino el ultimo paquete recibido

; Juegos. Las dos de pantalla son para el proceso que la pidio con SYS_GFX.
.equ SYS_SPRITE, 35   ; r1 -> x, y, ancho, alto, datos, escala: pinta un dibujo de hasta 32x32 (un byte de color
                      ; por punto; el 0 no se pinta), con cada punto agrandado de 1 a 4 veces
.equ SYS_PAD, 36      ; r1 = 1 pide el mando y devuelve los botones apretados; 0 lo deja. Bits: 1 izquierda,
                      ; 2 derecha, 4 arriba, 8 abajo, 16 A, 32 B, 64 Enter, 128 Esc. Mientras un proceso lo
                      ; tiene, las teclas no llegan a la terminal y Ctrl+C lo termina
.equ SYS_MILLIS, 37   ; devuelve los milisegundos desde que arranco la maquina
.equ SYS_SLEEP, 38    ; r1 = milisegundos que duerme el proceso (hasta 60000)
.equ SYS_FLIP, 39     ; r1 = 1 muestra lo dibujado y retiene ese cuadro hasta la proxima; 0 pantalla en vivo

; Tuberias. Un proceso con una tuberia de salida escribe en ella con SYS_PUTC y SYS_PUTS en lugar de la
; consola; con una de entrada, SYS_GETC saca de ella en lugar del teclado y devuelve -1 cuando ya no
; queda nada ni nadie que escriba (si vuelve a pedir, se lo termina).
.equ SYS_PIPE, 40     ; crea una tuberia; devuelve su numero (de 1 a 3) o -1
.equ SYS_SPAWNIO, 41  ; como SYS_SPAWN, con r3 = entrada + 256 * salida (tuberias creadas por este proceso; 0 = teclado o consola)
.equ SYS_PCLOSE, 42   ; r1 = tuberia: el que la creo la suelta, despues de crear los procesos que la usan
.equ SYS_PIPED, 43    ; r1 = 0 la entrada, 1 la salida: devuelve 1 si es una tuberia, 0 si es el teclado o la consola

; Carpetas. Donde va un nombre de archivo puede ir una ruta: "docs/nota", "/docs/nota", "../nota". Cada nombre
; tiene hasta 19 caracteres y la ruta entera hasta 63. Una ruta que no empieza con barra sale de la carpeta actual
; del proceso, que se hereda del que lo lanzo. SYS_UNLINK borra una carpeta si esta vacia y nadie esta en ella;
; SYS_RENAME muda un archivo de carpeta, y a una carpeta solo le cambia el nombre.
.equ SYS_MKDIR, 44    ; r1 = ruta: crea una carpeta (hasta 3 una adentro de otra); 0 o -1
.equ SYS_CHDIR, 45    ; r1 = ruta de una carpeta: pasa a ser la actual; 0 o -1
.equ SYS_GETCWD, 46   ; r1 = bufer de 64 bytes: deja la ruta de la carpeta actual ("/" es la raiz); 0 o -1
.equ SYS_NOW, 51      ; devuelve la fecha y la hora de la maquina: segundos desde 1970 en hora local, o 0 si no tiene calendario
.equ SYS_FDATE, 52    ; r1 = ruta de un archivo o una carpeta: devuelve cuando cambio por ultima vez (como SYS_NOW), 0 si no
                      ; tiene fecha guardada, o -1 si no existe. La fecha se anota al crearlo, escribirlo o achicarlo; cambiarle
                      ; el nombre o la marca de solo lectura no la toca. Un disco de formato anterior al 3 no guarda fechas
.equ SYS_DATESTR, 53  ; r1 = una fecha (mayor que 0), r2 = bufer de 17 bytes: deja "AAAA-MM-DD HH:MM" terminado en 0; 0 o -1
.equ SYS_LINK, 54     ; r1 = ruta de un archivo, r2 = ruta nueva: le da otro nombre al mismo archivo (no a una carpeta); 0 o -1.
                      ; Lo que se escribe por un nombre se lee por el otro, y la marca de solo lectura y la fecha son del archivo.
                      ; SYS_UNLINK saca un nombre: el contenido se va con el ultimo. Cada nombre ocupa una entrada del directorio
.equ SYS_NLINK, 55    ; r1 = ruta: cuantos nombres tiene ese archivo (1 si no se le dio otro, y 1 para una carpeta), o -1
.equ SYS_GETUID, 56   ; devuelve el usuario del proceso: un numero de 0 a 7; el 0 es el sistema, que puede todo
.equ SYS_SETUID, 57   ; r1 = usuario: el proceso (y los que lance) pasan a serlo. Solo el sistema, y no hay vuelta; 0 o -1
.equ SYS_CHOWN, 58    ; r1 = ruta, r2 = usuario: le cambia el dueno a un archivo o una carpeta. Solo el sistema; 0 o -1
.equ SYS_CHMOD, 59    ; r1 = ruta, r2 = 0 comun (los demas leen y no cambian), 1 privado (los demas ni leen ni entran),
                      ; 2 compartido (los demas tambien cambian), 3 del grupo del dueno, o -1 para preguntar: devuelve como quedo, o -1.
                      ; Lo cambia el dueno o el sistema
.equ SYS_OWNER, 60    ; r1 = ruta: devuelve el dueno, mas 8 si es privado o 16 si es compartido; o -1
.equ SYS_SYMLINK, 61  ; r1 = destino (una ruta, de hasta 63 letras; no hace falta que exista), r2 = ruta nueva: crea un
                      ; enlace por ruta; 0 o -1. Quien pasa por ese nombre sigue por el destino: sirve para archivos y
                      ; carpetas, y puede quedar roto. Un destino sin barra adelante sale de la carpeta del enlace.
                      ; Borrar y renombrar trabajan sobre el enlace; lo demas lo sigue (hasta 8 por llamada)
.equ SYS_READLINK, 62 ; r1 = ruta de un enlace por ruta, r2 = bufer de 64 bytes: deja el destino y devuelve su largo; o -1
.equ SYS_GROUP, 65    ; r1 = usuario (1 a 7), r2 = grupo (0 ninguno, 1 a 7) o -1 para preguntar: devuelve el grupo de ese
                      ; usuario, o -1. Cada usuario esta en un grupo o en ninguno; solo el sistema lo cambia. Un archivo
                      ; con SYS_CHMOD en 3 es del grupo de su dueno: lo leen y lo cambian los de ese grupo, y nadie mas.
                      ; SYS_OWNER suma 64 (y 8) si es del grupo
.equ SYS_CALLER, 63   ; devuelve el usuario del proceso que lanzo a este
.equ SYS_LEND, 64     ; r1 = ruta de un archivo, r2 = 1 lo presta, 0 deja de prestarlo, -1 pregunta: devuelve como quedo, o -1.
                      ; Un programa prestado corre con el usuario de su dueno y no con el de quien lo lanza (SYS_CALLER le
                      ; dice quien fue). Solo el sistema lo cambia; escribirlo o cambiarle el dueno le saca la marca.
                      ; SYS_OWNER suma 32 si esta prestado
.equ SYS_CODE, 66     ; r1 = 0 a 255: el codigo con el que va a terminar este proceso (0, el de siempre, es que anduvo
                      ; bien); 0 o -1. El kernel pone 128 si termina por una falla, 129 si lo termina otro y 130 con Ctrl+C
.equ SYS_CHILD, 67    ; r1 = pid de un proceso que uno lanzo y ya termino: devuelve su codigo, o -1 si sigue corriendo
.equ SYS_INTR, 68     ; devuelve 1 si se apreto Ctrl+C desde la ultima vez que se pregunto (solo le llega a una shell)
.equ SYS_SETENV, 69   ; r1 = las variables ("NOMBRE=VALOR" con su 0, una atras de otra, y un 0 mas), r2 = bytes (hasta 528):
                      ; reemplazan a las del proceso, y las heredan los que lance despues; 0 o -1
.equ SYS_GETENV, 70   ; r1 = nombre, r2 = bufer de 48 bytes: deja el valor de esa variable y devuelve su largo, o -1.
                      ; Con r1 = 0 y un bufer de 528 bytes, deja todas como las guarda SYS_SETENV y devuelve 0
.equ SYS_RMTREE, 49   ; r1 = ruta: borra una carpeta con todo lo que tiene adentro (o un archivo, como SYS_UNLINK); 0 o -1.
                      ; No borra nada si adentro hay un archivo abierto o un proceso parado; la raiz no se puede nombrar
