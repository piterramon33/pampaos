; sh: interprete de comandos minimo de PampaOS.
; Lee una linea, reconoce los comandos internos y, si no es ninguno,
; intenta ejecutar un programa con ese nombre y espera a que termine.
; Con barras (A | B | C) arma una tuberia: lo que escribe cada programa
; lo lee el que sigue.

.include "os/lib/sys.inc"

.equ LINE_MAX, 62
.equ NSTAGE, 4                ; programas en una tuberia (el kernel tiene 3 tuberias)

start:
    LI r1, s_welcome
    CALL u_puts

prompt:
    LI r1, cwdbuf             ; fuera de la raiz, el indicador dice en que carpeta esta
    LI r0, SYS_GETCWD
    SYSCALL
    CMPI r0, 0
    JNE prompt_root
    LI r1, cwdbuf
    LB r2, [r1+1]
    CMPI r2, 0
    JEQ prompt_root
    CALL u_puts
    LI r1, ' '
    CALL u_putc
prompt_root:
    LI r1, s_prompt
    CALL u_puts
    LI r8, linebuf            ; r8 = inicio de la linea
    LI r9, 0                  ; r9 = largo

read_key:
    LI r0, SYS_GETC
    SYSCALL
    CMPI r0, 10
    JEQ line_done
    CMPI r0, 8
    JEQ backspace
    CMPI r0, 32               ; ignora otros caracteres de control
    JLT read_key
    CMPI r0, 127              ; y suprimir
    JGE read_key
    CMPI r9, LINE_MAX
    JGE read_key
    ADD r2, r8, r9
    SB r0, [r2]
    ADDI r9, r9, 1
    MOV r1, r0
    CALL u_putc               ; eco
    JMP read_key

backspace:
    CMPI r9, 0
    JEQ read_key
    ADDI r9, r9, -1
    LI r1, 8
    CALL u_putc
    JMP read_key

line_done:
    ADD r2, r8, r9
    LI r3, 0
    SB r3, [r2]
    LI r1, 10
    CALL u_putc
    CMPI r9, 0
    JEQ prompt

    MOV r1, r8                ; con una barra, es una tuberia
find_bar:
    LB r2, [r1]
    CMPI r2, '|'
    JEQ pipeline
    ADDI r1, r1, 1
    CMPI r2, 0
    JNE find_bar

    ; Corta la linea en el primer espacio: r8 = comando, r10 = argumentos.
    MOV r1, r8
    CALL u_split
    MOV r10, r0
    MOV r1, r8
    LI r2, c_ayuda
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_ayuda
    MOV r1, r8
    LI r2, c_ps
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_ps
    MOV r1, r8
    LI r2, c_mem
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_mem
    MOV r1, r8
    LI r2, c_tics
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_tics
    MOV r1, r8
    LI r2, c_bg
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_bg
    MOV r1, r8
    LI r2, c_matar
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_matar
    MOV r1, r8
    LI r2, c_cd
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_cd

    ; No es un comando interno: se busca en el disco un programa con ese
    ; nombre y se ejecuta en primer plano con el resto de la linea.
    MOV r1, r8
    MOV r2, r10
    LI r0, SYS_SPAWN
    SYSCALL
    CMPI r0, 0
    JLT not_found
    MOV r1, r0
    LI r0, SYS_WAIT
    SYSCALL
    JMP prompt

not_found:
    LI r1, s_not_found
    CALL u_puts
    JMP prompt

; ------------------------------------------------------------
; Tuberias
; ------------------------------------------------------------
; Parte la linea en las barras (r11 = cuantos programas), crea una tuberia
; entre cada par de vecinos (r12 = cuantas), lanza los programas, suelta
; las tuberias y espera a que terminen todos.
pipeline:
    LI r11, 0
    MOV r12, r8               ; r12 = por donde va en la linea
pl_stage:
    LB r2, [r12]              ; saltea los espacios de adelante
    CMPI r2, ' '
    JNE pl_start
    ADDI r12, r12, 1
    JMP pl_stage
pl_start:
    CMPI r2, 0
    JEQ pl_empty
    CMPI r2, '|'
    JEQ pl_empty
    CMPI r11, NSTAGE
    JGE pl_many
    MOV r4, r11
    ADD r4, r4, r4
    ADD r4, r4, r4
    LI r3, stages
    ADD r3, r3, r4
    SW r12, [r3]
    ADDI r11, r11, 1
pl_scan:
    LB r2, [r12]
    CMPI r2, 0
    JEQ pl_last
    CMPI r2, '|'
    JEQ pl_cut
    ADDI r12, r12, 1
    JMP pl_scan
pl_cut:
    MOV r13, r12
    ADDI r12, r12, 1
    CALL pl_trim
    JMP pl_stage
pl_last:
    MOV r13, r12
    CALL pl_trim

    LI r12, 0                 ; una tuberia entre cada par de vecinos
pl_pipes:
    ADDI r2, r11, -1
    CMP r12, r2
    JGE pl_run
    LI r0, SYS_PIPE
    SYSCALL
    CMPI r0, 0
    JLT pl_nopipe
    MOV r4, r12
    ADD r4, r4, r4
    ADD r4, r4, r4
    LI r3, pipes
    ADD r3, r3, r4
    SW r0, [r3]
    ADDI r12, r12, 1
    JMP pl_pipes

pl_run:
    LI r13, 0                 ; r13 = programa que se esta lanzando
pl_spawn:
    CMP r13, r11
    JGE pl_started
    MOV r4, r13
    ADD r4, r4, r4
    ADD r4, r4, r4
    LI r5, pipes
    ADD r5, r5, r4            ; r5 -> su tuberia de salida; la de entrada es la anterior
    LI r3, 0
    CMPI r13, 0
    JEQ pl_first
    LW r3, [r5-4]
pl_first:
    ADDI r2, r11, -1
    CMP r13, r2
    JGE pl_final
    LW r6, [r5]
    LI r2, 256
    MUL r6, r6, r2
    ADD r3, r3, r6
pl_final:
    LI r5, stages
    ADD r5, r5, r4
    LW r1, [r5]
    MOV r7, r1
    CALL u_split              ; r0 = sus argumentos
    MOV r2, r0
    MOV r1, r7
    LI r0, SYS_SPAWNIO
    SYSCALL
    CMPI r0, 0
    JLT pl_nospawn
    MOV r4, r13
    ADD r4, r4, r4
    ADD r4, r4, r4
    LI r5, pids
    ADD r5, r5, r4
    SW r0, [r5]
    ADDI r13, r13, 1
    JMP pl_spawn

pl_started:
    CALL pl_close
    LI r13, 0
pl_wait:
    CMP r13, r11
    JGE prompt
    MOV r4, r13
    ADD r4, r4, r4
    ADD r4, r4, r4
    LI r5, pids
    ADD r5, r5, r4
    LW r1, [r5]
    LI r0, SYS_WAIT
    SYSCALL
    ADDI r13, r13, 1
    JMP pl_wait

pl_nospawn:                   ; no se pudo lanzar uno: se terminan los anteriores
    CMPI r13, 0
    JEQ pl_nospawn_msg
    ADDI r13, r13, -1
    MOV r4, r13
    ADD r4, r4, r4
    ADD r4, r4, r4
    LI r5, pids
    ADD r5, r5, r4
    LW r1, [r5]
    LI r0, SYS_KILL
    SYSCALL
    JMP pl_nospawn
pl_nospawn_msg:
    CALL pl_close
    LI r1, s_pl_spawn
    CALL u_puts
    JMP prompt

pl_nopipe:
    CALL pl_close
    LI r1, s_pl_pipes
    CALL u_puts
    JMP prompt

pl_empty:
    LI r1, s_pl_empty
    CALL u_puts
    JMP prompt

pl_many:
    LI r1, s_pl_many
    CALL u_puts
    JMP prompt

; Termina el texto en r13 y le saca los espacios del final.
pl_trim:
    LI r3, 0
    SB r3, [r13]
    ADDI r13, r13, -1
    LB r2, [r13]
    CMPI r2, ' '
    JEQ pl_trim
    RET

; Suelta las r12 tuberias creadas.
pl_close:
    CMPI r12, 0
    JEQ pl_close_end
    ADDI r12, r12, -1
    MOV r4, r12
    ADD r4, r4, r4
    ADD r4, r4, r4
    LI r5, pipes
    ADD r5, r5, r4
    LW r1, [r5]
    LI r0, SYS_PCLOSE
    SYSCALL
    JMP pl_close
pl_close_end:
    RET

do_ayuda:
    LI r1, s_help
    CALL u_puts
    JMP prompt

do_ps:
    LI r0, SYS_PS
    SYSCALL
    JMP prompt

do_mem:
    LI r0, SYS_MEMFREE
    SYSCALL
    MOV r1, r0
    CALL u_putdec
    LI r1, s_mem
    CALL u_puts
    JMP prompt

do_tics:
    LI r0, SYS_TICKS
    SYSCALL
    MOV r1, r0
    CALL u_putdec
    LI r1, s_tics
    CALL u_puts
    JMP prompt

do_bg:
    MOV r1, r10               ; "NOMBRE argumentos"
    CALL u_split
    MOV r2, r0
    MOV r1, r10
    LI r0, SYS_SPAWN
    SYSCALL
    CMPI r0, 0
    JLT not_found
    MOV r11, r0
    LI r1, s_bg1
    CALL u_puts
    MOV r1, r11
    CALL u_putdec
    LI r1, s_bg2
    CALL u_puts
    JMP prompt

do_cd:
    MOV r1, r10               ; cd solo vuelve a la raiz
    LB r2, [r1]
    CMPI r2, 0
    JNE cd_go
    LI r1, s_root
cd_go:
    LI r0, SYS_CHDIR
    SYSCALL
    CMPI r0, 0
    JEQ prompt
    LI r1, s_cd_err
    CALL u_puts
    JMP prompt

do_matar:
    MOV r1, r10
    CALL u_atoi
    MOV r1, r0
    LI r0, SYS_KILL
    SYSCALL
    CMPI r0, 0
    JEQ prompt
    LI r1, s_kill_err
    CALL u_puts
    JMP prompt

.include "os/lib/ulib.inc"

c_ayuda:  .asciz "ayuda"
c_ps:     .asciz "ps"
c_mem:    .asciz "mem"
c_tics:   .asciz "tics"
c_bg:     .asciz "bg"
c_matar:  .asciz "matar"
c_cd:     .asciz "cd"
s_root:   .asciz "/"
s_cd_err: .asciz "no existe esa carpeta\n"

s_welcome:   .asciz "Escribi 'ayuda' para ver los comandos.\n"
s_prompt:    .asciz "pampa> "
s_not_found: .asciz "no existe ese comando o programa\n"
s_mem:       .asciz " bytes libres\n"
s_tics:      .asciz " tics desde el arranque\n"
s_bg1:       .asciz "[pid "
s_bg2:       .asciz "] en segundo plano\n"
s_kill_err:  .asciz "no se pudo terminar ese proceso\n"
s_pl_empty:  .asciz "falta un programa a un lado de la barra\n"
s_pl_many:   .asciz "una tuberia admite hasta 4 programas\n"
s_pl_pipes:  .asciz "no quedan tuberias libres\n"
s_pl_spawn:  .asciz "no se pudo armar la tuberia: solo van programas del disco, y hasta 8 procesos\n"
s_help:
    .ascii "Comandos internos:\n"
    .ascii "  ayuda       muestra esta lista\n"
    .ascii "  ps          procesos en ejecucion\n"
    .ascii "  mem         memoria libre del kernel\n"
    .ascii "  tics        tics del temporizador\n"
    .ascii "  bg NOMBRE   ejecuta un programa en segundo plano\n"
    .ascii "  matar PID   termina un proceso\n"
    .ascii "  cd CARPETA  entra a una carpeta (cd .. sube, cd solo vuelve a la raiz)\n"
    .ascii "Cualquier otra palabra ejecuta el programa del disco con ese nombre:\n"
    .ascii "  ls [CARPETA]       archivos y carpetas de donde estas\n"
    .ascii "  cat ARCHIVO        muestra un archivo\n"
    .ascii "  escribir ARCHIVO TEXTO\n"
    .ascii "  cp ORIGEN DESTINO  copia un archivo\n"
    .ascii "  rm ARCHIVO         borra un archivo, o una carpeta vacia\n"
    .ascii "  mkdir CARPETA      crea una carpeta\n"
    .ascii "  mv ORIGEN DESTINO  cambia el nombre, o muda un archivo a una carpeta\n"
    .ascii "Donde va un archivo puede ir una ruta: cat docs/nota, cp nota /docs/copia\n"
    .ascii "  df                 espacio libre en el disco\n"
    .ascii "  hola, contar, primos, crash, bucle\n"
    .ascii "Escritos en Pampa, el lenguaje de PampaOS:\n"
    .ascii "  fib                numeros de Fibonacci\n"
    .ascii "  wc ARCHIVO         cuenta lineas, palabras y bytes\n"
    .ascii "  adivina            un juego\n"
    .ascii "  dibujo             pintar con el raton en la pantalla grafica\n"
    .ascii "Con ventana (van con bg adelante, y se pueden abrir varios):\n"
    .ascii "  bg contador        botones que suman y restan\n"
    .ascii "  bg reloj           cuenta los tics\n"
    .ascii "  bg editor ARCHIVO  editor de texto (Esc devuelve el teclado)\n"
    .ascii "Herramientas (solas, dicen como se usan):\n"
    .ascii "  vc                 versiones guardadas de un archivo\n"
    .ascii "  paq lista          paquetes: paq instalar NOMBRE, paq quitar NOMBRE\n"
    .ascii "  bd                 base de datos: tablas con filas (salir termina)\n"
    .ascii "  resumen ARCHIVO    resumen (hash) del archivo\n"
    .ascii "  cifra              cifra y recupera archivos con una clave\n"
    .ascii "  cadena             cadena de bloques: cadena agregar TEXTO, cadena ver\n"
    .ascii "Tuberias: lo que escribe un programa lo lee el siguiente (hasta 4):\n"
    .ascii "  ls | wc            cuenta los archivos; tambien leen asi cat y guardar\n"
    .ascii "  ls | guardar lista deja en un archivo lo que escribe otro programa\n"
    .ascii "Juegos (flechas o WASD, espacio, Esc sale):\n"
    .ascii "  tero               un tero junta huevos y esquiva zorros\n"
    .ascii "Red (la otra maquina es la 2):\n"
    .ascii "  navegador 2/       navegador web; navegador solo dice como se usa\n"
    .ascii "  bg servidor        servidor web: entrega los archivos del disco\n"
    .asciz "Ctrl+C corta el programa en primer plano.\n"

linebuf: .space 64
cwdbuf:  .space 64
.align 4
stages:  .space NSTAGE*4      ; donde empieza cada programa de la tuberia
pipes:   .space NSTAGE*4      ; las tuberias creadas
pids:    .space NSTAGE*4      ; y los procesos
