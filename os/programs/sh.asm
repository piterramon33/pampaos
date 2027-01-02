; sh: interprete de comandos minimo de PampaOS.
; Lee una linea, reconoce los comandos internos y, si no es ninguno,
; intenta ejecutar un programa con ese nombre y espera a que termine.
; Con barras (A | B | C) arma una tuberia: lo que escribe cada programa
; lo lee el que sigue. "PROG > ARCHIVO" y "PROG < ARCHIVO" tambien son
; tuberias: al final se agrega un guardar, o al principio un cat.
; NOMBRE=TEXTO guarda una variable y $NOMBRE la pega en cualquier linea.
; correr ARCHIVO [ARGS] ejecuta los renglones de un archivo; en un guion hay
; si/sino/fin y mientras/fin, y $1..$9 son sus argumentos. Un guion puede
; correr otro, hasta NSCR uno adentro de otro. $? es el codigo de salida de
; la ultima orden (0 si anduvo bien).
;
; Antes de mirar una linea se la copia a expbuf pegando las variables. Los
; signos | < > $ que estan entre comillas o despues de una barra invertida
; se copian con el bit alto puesto, para que no se tomen por operadores, y
; se les saca justo antes de pasarle el texto a un programa.

.include "os/lib/sys.inc"

.equ LINE_MAX, 62
.equ NSTAGE, 4                ; programas en una tuberia (el kernel tiene 3 tuberias)
.equ NVAR, 8                  ; variables
.equ VNAME, 16                ; nombre de una variable, con el 0
.equ VVAL, 48                 ; su texto, con el 0
.equ VAR_SIZE, 64
.equ ENV_SIZE, 528            ; lo que el kernel guarda de las variables de un proceso
.equ NHIST, 16                ; ordenes que recuerda el historial
.equ NBLK, 8                  ; bloques uno adentro de otro en un guion
.equ NSCR, 4                  ; guiones uno adentro de otro (cada uno es un archivo abierto)
.equ SC_SIZE, 140+NBLK*8      ; lo que se guarda de un guion: de script_fd a sargs

start:
    PUSH r1                   ; empieza con las variables que heredo
    CALL env_load
    POP r1
    LB r2, [r1]               ; "sh NOMBRE" es una shell dentro de otra (la lanza
    CMPI r2, 0                ; como): NOMBRE va en el indicador y salir la termina
    JEQ first
    LI r3, who
    LI r4, 15
who_copy:
    LB r2, [r1]
    CMPI r2, 0
    JEQ prompt
    SB r2, [r3]
    ADDI r1, r1, 1
    ADDI r3, r3, 1
    ADDI r4, r4, -1
    CMPI r4, 0
    JNE who_copy
    JMP prompt
first:
    CALL locked               ; si el sistema tiene clave, esta shell no atiende
    CMPI r0, 0                ; a nadie: corre entrar una y otra vez, y cada
    JEQ open                  ; sesion es una shell lanzada por el
login:
    LI r1, c_entrar
    LI r2, 0
    LI r0, SYS_SPAWN
    SYSCALL
    CMPI r0, 0
    JLT login_wait
    MOV r1, r0
    LI r0, SYS_WAIT
    SYSCALL
    JMP login
login_wait:
    LI r1, s_no_login
    CALL u_puts
    LI r1, 5000
    LI r0, SYS_SLEEP
    SYSCALL
    JMP login

; locked: r0 = 1 si /claves vale (un archivo de verdad, del sistema y privado)
; y tiene un renglon para el sistema ("0 ...").
locked:
    LI r1, s_claves
    LI r2, lockbuf
    LI r0, SYS_READLINK
    SYSCALL
    CMPI r0, 0
    JGE locked_no
    LI r1, s_claves
    LI r0, SYS_OWNER
    SYSCALL
    CMPI r0, 8
    JNE locked_no
    LI r1, s_claves
    LI r2, 0
    LI r0, SYS_OPEN
    SYSCALL
    CMPI r0, 0
    JLT locked_no
    MOV r12, r0
    MOV r1, r12
    LI r2, lockbuf
    LI r3, 252
    LI r0, SYS_READ
    SYSCALL
    MOV r13, r0
    MOV r1, r12
    LI r0, SYS_CLOSE
    SYSCALL
    LI r4, lockbuf
locked_line:
    CMPI r13, 28
    JLT locked_no
    LB r5, [r4]
    CMPI r5, '0'
    JNE locked_next
    LB r5, [r4+1]
    CMPI r5, ' '
    JNE locked_next
    LI r0, 1
    RET
locked_next:
    ADDI r4, r4, 28
    ADDI r13, r13, -28
    JMP locked_line
locked_no:
    LI r0, 0
    RET

open:
    LI r1, s_welcome
    CALL u_puts

prompt:
    LI r4, ran                ; si corrio una orden, su codigo pasa a ser $?, y si
    LW r2, [r4]               ; era la condicion de un si o un mientras, se decide
    CMPI r2, 0
    JEQ prompt_next
    LI r2, 0
    SW r2, [r4]
    LI r4, new_code
    LW r2, [r4]
    LI r4, last_code
    SW r2, [r4]
    LI r4, pend
    LW r3, [r4]
    CMPI r3, 0
    JEQ prompt_next
    CALL cond_done
    CMPI r0, 0
    JLT blk_full
prompt_next:
    LI r4, script_fd          ; mientras corre un guion, las lineas salen de el
    LW r4, [r4]
    CMPI r4, 0
    JGE script_line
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
    LI r1, who
    LB r2, [r1]
    CMPI r2, 0
    JEQ prompt_plain
    CALL u_puts
    LI r1, s_gt
    CALL u_puts
    JMP prompt_read
prompt_plain:
    LI r1, s_prompt
    CALL u_puts
prompt_read:
    LI r4, hpos               ; cada renglon empieza sin mirar el historial
    LI r2, 0
    SW r2, [r4]
    LI r8, linebuf            ; r8 = inicio de la linea
    LI r9, 0                  ; r9 = largo
    LI r11, 0                 ; r11 = 1 si alguna tecla ya no entro
    LI r12, 0                 ; r12 = donde esta el cursor (0 a r9)
    LI r4, tabq
    SW r2, [r4]

read_key:
    LI r4, tabq               ; lo que completo Tab se escribe solo, letra por
    LW r2, [r4]               ; letra, como si se lo tecleara
    CMPI r2, 0
    JEQ rk_getc
    LB r0, [r2]
    CMPI r0, 0
    JEQ rk_tab_end
    ADDI r2, r2, 1
    SW r2, [r4]
    JMP rk_char
rk_tab_end:
    SW r0, [r4]
rk_getc:
    LI r0, SYS_GETC
    SYSCALL
    CMPI r0, 10
    JEQ line_done
    CMPI r0, 9                ; Tab: completa el nombre que se empezo a escribir
    JEQ key_tab
    CMPI r0, 8
    JEQ backspace
    CMPI r0, 17               ; flecha izquierda y derecha: mueven el cursor
    JEQ key_left
    CMPI r0, 18
    JEQ key_right
    CMPI r0, 19               ; flecha arriba y abajo: el historial
    JEQ hist_up
    CMPI r0, 20
    JEQ hist_down
    CMPI r0, 127              ; suprimir: saca la letra de abajo del cursor
    JEQ key_del
    CMPI r0, 32               ; ignora otros caracteres de control
    JLT read_key
    CMPI r0, 127
    JGE read_key
rk_char:
    CMPI r9, LINE_MAX
    JGE key_over
    CMP r12, r9
    JLT key_insert
    ADD r2, r8, r9            ; al final: se agrega y se muestra
    SB r0, [r2]
    ADDI r9, r9, 1
    ADDI r12, r12, 1
    MOV r1, r0
    CALL u_putc               ; eco
    JMP read_key
key_over:                     ; no entra: no se muestra, y la linea no se va a ejecutar
    LI r11, 1
    JMP read_key

backspace:
    LI r11, 0                 ; lo que queda es lo que se ve
    CMPI r12, 0
    JEQ read_key
    CMP r12, r9
    JLT bs_mid
    ADDI r9, r9, -1           ; al final: se borra la ultima
    ADDI r12, r12, -1
    LI r1, 8
    CALL u_putc
    JMP read_key
bs_mid:                       ; en el medio: es suprimir la de la izquierda
    MOV r13, r9
    SUB r13, r13, r12
    ADDI r12, r12, -1
    JMP del_at

; Edicion en el medio del renglon. La terminal solo escribe y borra al
; final, y entiende dos codigos que mueven el cursor sin tocar el texto: 17
; (izquierda) y 18 (derecha). Cada cambio en el medio vuelve a dibujar el
; renglon: lleva el cursor al final, borra todo, lo escribe de nuevo y deja
; el cursor en su lugar.
key_left:
    CMPI r12, 0
    JEQ read_key
    ADDI r12, r12, -1
    LI r1, 17
    CALL u_putc
    JMP read_key
key_right:
    CMP r12, r9
    JGE read_key
    ADDI r12, r12, 1
    LI r1, 18
    CALL u_putc
    JMP read_key

key_insert:                   ; r0 = la letra: corre la cola un lugar y la pone
    MOV r13, r9
    SUB r13, r13, r12         ; r13 = cuanto habia del cursor al final
    MOV r10, r9               ; r10 = el largo que se ve
    MOV r4, r9
ki_shift:
    CMP r4, r12
    JLE ki_put
    ADD r2, r8, r4
    LB r3, [r2-1]
    SB r3, [r2]
    ADDI r4, r4, -1
    JMP ki_shift
ki_put:
    ADD r2, r8, r12
    SB r0, [r2]
    ADDI r9, r9, 1
    ADDI r12, r12, 1
    JMP line_redraw

key_del:
    LI r11, 0
    CMP r12, r9
    JGE read_key
    MOV r13, r9
    SUB r13, r13, r12
del_at:                       ; saca la letra que esta en r12
    MOV r10, r9
    MOV r4, r12
del_shift:
    ADDI r5, r9, -1
    CMP r4, r5
    JGE del_done
    ADD r2, r8, r4
    LB r3, [r2+1]
    SB r3, [r2]
    ADDI r4, r4, 1
    JMP del_shift
del_done:
    ADDI r9, r9, -1

; line_redraw: r13 = lo que habia del cursor al final, r10 = el largo que se
; ve. Deja a la vista el renglon nuevo (r9 letras) con el cursor en r12.
line_redraw:
    CMPI r13, 0
    JEQ lr_erase
    LI r1, 18
    CALL u_putc
    ADDI r13, r13, -1
    JMP line_redraw
lr_erase:
    CMPI r10, 0
    JEQ lr_print
    LI r1, 8
    CALL u_putc
    ADDI r10, r10, -1
    JMP lr_erase
lr_print:
    CMP r10, r9
    JGE lr_back
    ADD r2, r8, r10
    LB r1, [r2]
    CALL u_putc
    ADDI r10, r10, 1
    JMP lr_print
lr_back:
    MOV r13, r9
    SUB r13, r13, r12
lr_left:
    CMPI r13, 0
    JEQ read_key
    LI r1, 17
    CALL u_putc
    ADDI r13, r13, -1
    JMP lr_left

; ------------------------------------------------------------
; Tab completa la palabra que esta a la izquierda del cursor. La primera
; palabra del renglon es una orden: se busca entre las internas, lo que hay en
; la raiz (donde estan los programas) y lo de la carpeta actual; atras de una
; barra vertical, lo mismo sin las internas; las demas palabras son archivos
; de la carpeta actual. Con una barra en la palabra ("docs/no") se busca solo
; en esa carpeta. Si coincide un solo nombre se completa entero, con una barra
; atras si es una carpeta y un espacio si es una orden; si coinciden varios,
; se agrega lo que tienen en comun. Lo que se agrega lo saca read_key de tabq, asi que
; entra igual que una letra tecleada (tambien en el medio del renglon).
; SYS_READDIR solo muestra la carpeta actual: para mirar otra hay que ir y
; volver, y no se va si despues no se puede volver.
key_tab:
    MOV r4, r12               ; r4 = donde empieza la palabra
kt_back:
    CMPI r4, 0
    JEQ kt_word
    ADD r2, r8, r4
    LB r3, [r2-1]
    CMPI r3, ' '
    JEQ kt_word
    CMPI r3, '|'
    JEQ kt_word
    CMPI r3, '<'
    JEQ kt_word
    CMPI r3, '>'
    JEQ kt_word
    ADDI r4, r4, -1
    JMP kt_back
kt_word:
    LI r6, 1                  ; r6 = 1 la primera palabra, 2 atras de una barra, 0 otra
    MOV r5, r4
kt_first:
    CMPI r5, 0
    JEQ kt_kind
    ADD r2, r8, r5
    LB r3, [r2-1]
    ADDI r5, r5, -1
    CMPI r3, ' '
    JEQ kt_first
    LI r6, 2
    CMPI r3, '|'
    JEQ kt_kind
    LI r6, 0
kt_kind:
    LI r2, tabcmd
    SW r6, [r2]
    MOV r5, r12               ; r5 = donde empieza el nombre: atras de la ultima barra
kt_slash:
    CMP r5, r4
    JLE kt_split
    ADD r2, r8, r5
    LB r3, [r2-1]
    CMPI r3, '/'
    JEQ kt_split
    ADDI r5, r5, -1
    JMP kt_slash
kt_split:
    SUB r3, r12, r5           ; un nombre tiene hasta 19 letras
    CMPI r3, 19
    JGT read_key
    LI r7, tabplen
    SW r3, [r7]
    LI r7, tabpre             ; lo escrito del nombre
    MOV r2, r5
kt_cp_pre:
    CMP r2, r12
    JGE kt_cp_pre_end
    ADD r3, r8, r2
    LB r3, [r3]
    SB r3, [r7]
    ADDI r7, r7, 1
    ADDI r2, r2, 1
    JMP kt_cp_pre
kt_cp_pre_end:
    LI r3, 0
    SB r3, [r7]
    LI r7, tabdir             ; y la carpeta, si la palabra trae una
    MOV r2, r4
kt_cp_dir:
    CMP r2, r5
    JGE kt_cp_dir_end
    ADD r3, r8, r2
    LB r3, [r3]
    SB r3, [r7]
    ADDI r7, r7, 1
    ADDI r2, r2, 1
    JMP kt_cp_dir
kt_cp_dir_end:
    LI r3, 0
    SB r3, [r7]
    SUB r2, r5, r4            ; "docs/" es la carpeta docs; "/" sola es la raiz
    CMPI r2, 2
    JLT kt_scan
    SB r3, [r7-1]
kt_scan:
    LI r2, tabn
    LI r3, 0
    SW r3, [r2]
    LI r2, tabdir
    LB r3, [r2]
    CMPI r3, 0
    JNE kt_in_dir
    LI r2, tabcmd
    LW r3, [r2]
    CMPI r3, 0
    JEQ kt_here
    CMPI r3, 1
    JNE kt_root
    LI r10, tab_cmds          ; las ordenes internas
kt_cmds:
    LW r1, [r10]
    CMPI r1, 0
    JEQ kt_root
    LI r2, 1
    CALL tab_take
    ADDI r10, r10, 4
    JMP kt_cmds
kt_root:
    CALL tab_home
    CMPI r0, 0
    JNE kt_here
    LI r1, cwdbuf
    LB r2, [r1+1]
    CMPI r2, 0
    JEQ kt_here               ; ya esta en la raiz
    LI r1, s_root
    CALL tab_visit
kt_here:
    CALL tab_list
    JMP kt_apply
kt_in_dir:
    CALL tab_home
    CMPI r0, 0
    JNE read_key
    LI r1, tabdir
    CALL tab_visit
kt_apply:
    LI r2, tabn
    LW r3, [r2]
    CMPI r3, 0
    JEQ read_key
    LI r1, tabbuf
    CALL u_strlen
    LI r2, tabn
    LW r3, [r2]
    CMPI r3, 1
    JNE kt_fit
    LI r4, tabbuf             ; uno solo: una carpeta lleva su barra, y una orden
    ADD r4, r4, r0            ; o un archivo un espacio, salvo que a la derecha
    LI r5, '/'                ; del cursor ya haya uno
    LI r2, tabkind
    LW r2, [r2]
    CMPI r2, 2
    JEQ kt_suffix
    LI r5, ' '
    CMP r12, r9
    JGE kt_suffix
    ADD r2, r8, r12
    LB r2, [r2]
    CMPI r2, ' '
    JEQ kt_fit
kt_suffix:
    SB r5, [r4]
    LI r5, 0
    SB r5, [r4+1]
    ADDI r0, r0, 1
kt_fit:
    LI r2, tabplen
    LW r2, [r2]
    SUB r0, r0, r2            ; r0 = cuantas letras se agregan
    CMPI r0, 0
    JLE read_key
    ADD r3, r9, r0            ; si no entra entero no se agrega nada: un renglon
    CMPI r3, LINE_MAX         ; cortado no se ejecutaria
    JGT read_key
    LI r3, tabbuf
    ADD r3, r3, r2
    LI r4, tabq
    SW r3, [r4]
    JMP read_key

; tab_home: deja en cwdbuf la carpeta actual y prueba que se pueda volver a
; ella. Devuelve 0 en r0 si se puede.
tab_home:
    LI r1, cwdbuf
    LI r0, SYS_GETCWD
    SYSCALL
    CMPI r0, 0
    JNE th_ret
    LI r1, cwdbuf
    LI r0, SYS_CHDIR
    SYSCALL
th_ret:
    RET

; tab_visit: junta los nombres de la carpeta en r1 y vuelve a la de cwdbuf.
tab_visit:
    LI r0, SYS_CHDIR
    SYSCALL
    CMPI r0, 0
    JNE tv_ret
    CALL tab_list
    LI r1, cwdbuf
    LI r0, SYS_CHDIR
    SYSCALL
tv_ret:
    RET

; tab_list: le pasa a tab_take cada nombre de la carpeta actual.
tab_list:
    LI r10, 0
tl_loop:
    MOV r1, r10
    LI r2, tabent
    LI r0, SYS_READDIR
    SYSCALL
    CMPI r0, 0
    JLT tl_ret
    ADDI r10, r10, 1
    CMPI r0, 0                ; una entrada vacia, o de otra carpeta
    JEQ tl_loop
    CMPI r0, 3
    JEQ tl_loop
    MOV r2, r0
    LI r1, tabent
    CALL tab_take
    JMP tl_loop
tl_ret:
    RET

; tab_take: r1 = un nombre, r2 = 2 si es una carpeta. Si empieza con lo
; escrito (tabpre), entra en la cuenta: tabbuf queda con lo que tienen en
; comun los que van. El mismo nombre dos veces (en la raiz y aca) cuenta una.
; Usa r1 a r6.
tab_take:
    LI r3, tabpre
    MOV r4, r1
tt_pre:
    LB r5, [r3]
    CMPI r5, 0
    JEQ tt_match
    LB r6, [r4]
    CMP r5, r6
    JNE tt_ret
    ADDI r3, r3, 1
    ADDI r4, r4, 1
    JMP tt_pre
tt_match:
    LI r3, tabn
    LW r4, [r3]
    CMPI r4, 0
    JNE tt_more
    LI r4, 1                  ; el primero: se copia entero
    SW r4, [r3]
    LI r3, tabkind
    SW r2, [r3]
    LI r3, tabbuf
tt_copy:
    LB r5, [r1]
    SB r5, [r3]
    ADDI r1, r1, 1
    ADDI r3, r3, 1
    CMPI r5, 0
    JNE tt_copy
    RET
tt_more:
    LI r3, tabbuf
tt_lcp:
    LB r5, [r3]
    LB r6, [r1]
    CMP r5, r6
    JNE tt_cut
    CMPI r5, 0
    JEQ tt_ret                ; el mismo nombre otra vez
    ADDI r3, r3, 1
    ADDI r1, r1, 1
    JMP tt_lcp
tt_cut:
    LI r5, 0
    SB r5, [r3]
    LI r3, tabn
    LW r4, [r3]
    ADDI r4, r4, 1
    SW r4, [r3]
tt_ret:
    RET

line_done:
    ADD r2, r8, r9
    LI r3, 0
    SB r3, [r2]
    LI r1, 10
    CALL u_putc
    CMPI r11, 0               ; una linea cortada seria otra orden: no se ejecuta
    JNE key_long
    CMPI r9, 0
    JEQ prompt
    CALL hist_add             ; lo que se escribe en el teclado queda en el historial

have_line:                    ; hay una linea en linebuf
    LI r8, linebuf
hl_space:                     ; los espacios de adelante no cuentan
    LB r2, [r8]
    CMPI r2, ' '
    JNE hl_start
    ADDI r8, r8, 1
    JMP hl_space
hl_start:
    CMPI r2, 0                ; un renglon en blanco
    JEQ prompt
    CMPI r2, '#'              ; un comentario
    JEQ prompt
    CALL keyword              ; si, sino, mientras y fin se miran antes que nada:
    MOV r11, r1               ; un renglon salteado no se expande ni se ejecuta
    LI r4, skip
    LW r3, [r4]
    CMPI r3, 0
    JNE hl_skipping
    CMPI r0, 0
    JEQ hl_cmd
    LI r4, script_fd
    LW r4, [r4]
    CMPI r4, 0
    JLT kw_typed
    CMPI r0, 3
    JEQ kw_sino
    CMPI r0, 4
    JEQ kw_fin
    LI r4, pend               ; si o mientras: la orden que sigue es la condicion
    SW r0, [r4]
    LI r4, line_pos
    LW r2, [r4]
    LI r4, pend_pos
    SW r2, [r4]
    LI r4, pend_neg
    LI r2, 0
    SW r2, [r4]
    MOV r8, r11
    LI r1, c_no               ; "no" adelante la da vuelta
    CALL word_is
    CMPI r0, 0
    JEQ kw_cond
    MOV r8, r0
    LI r4, pend_neg
    LI r2, 1
    SW r2, [r4]
kw_cond:
    LB r2, [r8]
    CMPI r2, 0
    JEQ kw_empty
hl_cmd:
    LI r4, ran
    LI r2, 1
    SW r2, [r4]
    LI r4, new_code
    LI r2, 0
    SW r2, [r4]
    MOV r10, r8
    CALL expand
    CMPI r0, 0
    JNE line_long
    LI r8, expbuf             ; r8 = la linea con las variables pegadas
    LB r2, [r8]
    CMPI r2, 0
    JEQ prompt
    CALL assign
    CMPI r0, 0
    JNE prompt

    MOV r1, r8                ; con una barra o una flecha, es una tuberia
find_bar:
    LB r2, [r1]
    CMPI r2, '|'
    JEQ pipeline
    CMPI r2, '<'
    JEQ pipeline
    CMPI r2, '>'
    JEQ pipeline
    ADDI r1, r1, 1
    CMPI r2, 0
    JNE find_bar
    MOV r1, r8
    CALL unmark

    ; Los espacios del final no son parte de la orden: sin esto le llegarian
    ; al programa pegados al ultimo argumento. En una tuberia los saca pl_trim.
    MOV r1, r8
    CALL u_strlen
    ADD r2, r8, r0
hl_trim:
    CMP r2, r8
    JLE hl_trimmed
    ADDI r2, r2, -1
    LB r3, [r2]
    CMPI r3, ' '
    JNE hl_trimmed
    LI r3, 0
    SB r3, [r2]
    JMP hl_trim
hl_trimmed:
    LB r2, [r8]               ; eran todos espacios: no hay orden
    CMPI r2, 0
    JEQ prompt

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
    MOV r1, r8
    LI r2, c_vars
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_vars
    MOV r1, r8
    LI r2, c_correr
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_correr
    MOV r1, r8
    LI r2, c_salir
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_salir
    MOV r1, r8
    LI r2, c_historial
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_historial
    MOV r1, r8
    LI r2, c_existe
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_existe
    MOV r1, r8
    LI r2, c_igual
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_igual
    MOV r1, r8
    LI r2, c_calc
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_calc
    MOV r1, r8
    LI r2, c_menor
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_menor
    MOV r1, r8
    LI r2, c_mayor
    CALL u_strcmp
    CMPI r0, 0
    JEQ do_mayor

    ; No es un comando interno: se busca en el disco un programa con ese
    ; nombre y se ejecuta en primer plano con el resto de la linea.
    MOV r1, r8
    MOV r2, r10
    LI r0, SYS_SPAWN
    SYSCALL
    CMPI r0, 0
    JLT not_found
    MOV r12, r0
    MOV r1, r12
    LI r0, SYS_WAIT
    SYSCALL
    MOV r1, r12               ; su codigo de salida es el de la orden
    LI r0, SYS_CHILD
    SYSCALL
    CMPI r0, 0
    JLT prompt
    MOV r2, r0
    JMP code_set

not_found:
    LI r1, s_not_found
    CALL u_puts
    LI r2, 127
    JMP code_set

; ------------------------------------------------------------
; Historial: las ultimas NHIST ordenes escritas en el teclado, en una rueda.
; hpos es cuantas para atras se esta mirando (0: el renglon nuevo).
; ------------------------------------------------------------
hist_up:
    LI r4, hpos
    LW r2, [r4]
    LI r5, hcount
    LW r3, [r5]
    CMP r2, r3
    JGE read_key
    ADDI r2, r2, 1
    SW r2, [r4]
    JMP hist_show
hist_down:
    LI r4, hpos
    LW r2, [r4]
    CMPI r2, 0
    JEQ read_key
    ADDI r2, r2, -1
    SW r2, [r4]
hist_show:                    ; borra lo que se ve y pone la orden de hpos
    CMP r12, r9               ; (el cursor va al final antes de borrar)
    JGE hs_erase
    ADDI r12, r12, 1
    LI r1, 18
    CALL u_putc
    JMP hist_show
hs_erase:
    CMPI r9, 0
    JEQ hs_load
    ADDI r9, r9, -1
    LI r1, 8
    CALL u_putc
    JMP hs_erase
hs_load:
    LI r11, 0
    LI r12, 0
    LI r4, hpos
    LW r1, [r4]
    CMPI r1, 0
    JEQ read_key
    CALL hist_entry
    MOV r6, r0
hs_copy:
    MOV r12, r9               ; el cursor queda al final de lo traido
    LB r2, [r6]
    CMPI r2, 0
    JEQ read_key
    ADD r3, r8, r9
    SB r2, [r3]
    ADDI r9, r9, 1
    MOV r1, r2
    CALL u_putc
    ADDI r6, r6, 1
    JMP hs_copy

; hist_entry: r1 = cuantas para atras (1 la ultima) -> r0 = esa orden. Usa r3 a r5.
hist_entry:
    LI r4, hhead
    LW r3, [r4]
    SUB r3, r3, r1
    ADDI r3, r3, NHIST
    LI r5, NHIST
    MOD r3, r3, r5
    LI r5, 64
    MUL r3, r3, r5
    LI r0, hist
    ADD r0, r0, r3
    RET

; hist_add: guarda la linea de linebuf, salvo que sea igual a la ultima. Usa r0 a r7.
hist_add:
    LI r4, hcount
    LW r2, [r4]
    CMPI r2, 0
    JEQ ha_put
    LI r1, 1
    CALL hist_entry
    MOV r2, r0
    LI r1, linebuf
    CALL u_strcmp
    CMPI r0, 0
    JEQ ha_ret
ha_put:
    LI r4, hhead
    LW r3, [r4]
    LI r5, 64
    MUL r3, r3, r5
    LI r2, hist
    ADD r2, r2, r3
    LI r1, linebuf
    CALL copy
    LI r4, hhead
    LW r3, [r4]
    ADDI r3, r3, 1
    LI r5, NHIST
    MOD r3, r3, r5
    SW r3, [r4]
    LI r4, hcount
    LW r2, [r4]
    CMPI r2, NHIST
    JGE ha_ret
    ADDI r2, r2, 1
    SW r2, [r4]
ha_ret:
    RET

; historial: las ordenes guardadas, de la mas vieja a la mas nueva.
do_historial:
    LI r4, hcount
    LW r11, [r4]
    LI r12, 1
dh_loop:
    CMPI r11, 0
    JEQ prompt
    MOV r1, r12
    CALL u_putdec
    LI r1, s_two
    CALL u_puts
    MOV r1, r11
    CALL hist_entry
    MOV r1, r0
    CALL u_puts
    LI r1, 10
    CALL u_putc
    ADDI r11, r11, -1
    ADDI r12, r12, 1
    JMP dh_loop

key_long:
    LI r1, s_key_long
    CALL u_puts
    JMP code_one

line_long:
    LI r1, s_long
    CALL u_puts
    JMP code_one

; Codigo de salida de una orden: code_one pone 1 (fallo), code_set el de r2.
code_one:
    LI r2, 1
code_set:
    LI r4, new_code
    SW r2, [r4]
    LI r4, ran
    LI r2, 1
    SW r2, [r4]
    JMP prompt

; code_mark: pone 1 sin dejar la rutina en la que esta. Usa r2 y r4.
code_mark:
    LI r4, new_code
    LI r2, 1
    SW r2, [r4]
    RET

; existe RUTA: 0 si hay un archivo o una carpeta con ese nombre.
do_existe:
    LB r2, [r10]
    CMPI r2, 0
    JEQ existe_uso
    MOV r1, r10
    LI r0, SYS_OWNER
    SYSCALL
    CMPI r0, 0
    JGE prompt
    JMP code_one
existe_uso:
    LI r1, s_existe_uso
    CALL u_puts
    JMP code_one

; igual A B: 0 si A (la primera palabra) es igual a B (lo demas).
do_igual:
    MOV r1, r10
    CALL u_split
    MOV r2, r0
    MOV r1, r10
    CALL u_strcmp
    CMPI r0, 0
    JEQ prompt
    JMP code_one

; ------------------------------------------------------------
; Cuentas: calc NOMBRE A OP B guarda en la variable el resultado de A OP B
; (+ - * / %, con enteros; / descarta el resto). menor A B y mayor A B son
; condiciones: comparan como numeros.
; ------------------------------------------------------------

; num_parse: r1 = texto -> r0 = el numero, r1 = lo que sigue (pasados los
; espacios), r2 = 0; o r2 = -1 si ahi no hay un entero. Usa r3 a r6.
num_parse:
    LI r0, 0
    LI r5, 0                  ; r5 = 1 si es negativo
    LI r6, 0                  ; r6 = digitos leidos
    LB r3, [r1]
    CMPI r3, '-'
    JNE np_digit
    LI r5, 1
    ADDI r1, r1, 1
np_digit:
    LB r3, [r1]
    CMPI r3, '0'
    JLT np_end
    CMPI r3, '9'
    JGT np_end
    CMPI r6, 10               ; mas de 10 digitos no entra en 32 bits
    JGE np_bad
    LI r4, 10
    MUL r0, r0, r4
    ADDI r3, r3, -48
    ADD r0, r0, r3
    ADDI r6, r6, 1
    ADDI r1, r1, 1
    JMP np_digit
np_end:
    CMPI r6, 0
    JEQ np_bad
    CMPI r3, 0
    JEQ np_ok
    CMPI r3, ' '
    JNE np_bad
np_space:
    LB r3, [r1]
    CMPI r3, ' '
    JNE np_ok
    ADDI r1, r1, 1
    JMP np_space
np_ok:
    LI r2, 0
    CMPI r5, 0
    JEQ np_ret
    LI r3, 0
    SUB r0, r3, r0
np_ret:
    RET
np_bad:
    LI r2, -1
    RET

do_calc:
    MOV r11, r10              ; r11 = el nombre de la variable
    MOV r1, r10
    CALL u_split
    MOV r12, r0               ; r12 = la cuenta
    LB r2, [r11]
    CMPI r2, 0
    JEQ calc_uso
    CMPI r2, '0'              ; un nombre no empieza con un numero
    JLT calc_name
    CMPI r2, '9'
    JLE calc_uso
calc_name:
    MOV r4, r11
calc_name_loop:
    LB r2, [r4]
    CMPI r2, 0
    JEQ calc_a_num
    CALL name_char
    CMPI r0, 0
    JEQ calc_uso
    ADDI r4, r4, 1
    JMP calc_name_loop
calc_a_num:
    MOV r1, r12
    CALL num_parse
    CMPI r2, 0
    JNE calc_num
    LI r4, calc_a
    SW r0, [r4]
    LB r3, [r1]               ; el signo de la cuenta, solo y con un espacio atras
    CMPI r3, 0
    JEQ calc_uso
    LI r4, calc_op
    SW r3, [r4]
    LB r3, [r1+1]
    CMPI r3, ' '
    JNE calc_uso
    ADDI r1, r1, 1
calc_sp:
    LB r3, [r1]
    CMPI r3, ' '
    JNE calc_b_num
    ADDI r1, r1, 1
    JMP calc_sp
calc_b_num:
    CALL num_parse
    CMPI r2, 0
    JNE calc_num
    LB r3, [r1]
    CMPI r3, 0
    JNE calc_uso
    MOV r6, r0                ; r5 = A, r6 = B
    LI r4, calc_a
    LW r5, [r4]
    LI r4, calc_op
    LW r3, [r4]
    CMPI r3, '+'
    JNE calc_minus
    ADD r5, r5, r6
    JMP calc_put
calc_minus:
    CMPI r3, '-'
    JNE calc_times
    SUB r5, r5, r6
    JMP calc_put
calc_times:
    CMPI r3, '*'
    JNE calc_div
    MUL r5, r5, r6
    JMP calc_put
calc_div:
    CMPI r3, '/'
    JNE calc_mod
    CMPI r6, 0
    JEQ calc_zero
    DIV r5, r5, r6
    JMP calc_put
calc_mod:
    CMPI r3, '%'
    JNE calc_uso
    CMPI r6, 0
    JEQ calc_zero
    MOD r5, r5, r6
calc_put:                     ; arma "NOMBRE=RESULTADO" y lo guarda como cualquier variable
    MOV r1, r11
    LI r2, calcbuf
    CALL copy
    LI r3, '='
    SB r3, [r2]
    ADDI r2, r2, 1
    CMPI r5, 0
    JGE calc_digits
    LI r3, '-'
    SB r3, [r2]
    ADDI r2, r2, 1
    LI r3, 0
    SUB r5, r3, r5
    CMPI r5, 0
    JGE calc_digits
    LI r1, s_intmin           ; el mas negativo no tiene positivo
    CALL copy
    JMP calc_set
calc_digits:
    LI r4, calcnum+11
    LI r3, 0
    SB r3, [r4]
    LI r6, 10
calc_dg:
    ADDI r4, r4, -1
    MOD r3, r5, r6
    ADDI r3, r3, '0'
    SB r3, [r4]
    DIV r5, r5, r6
    CMPI r5, 0
    JNE calc_dg
    MOV r1, r4
    CALL copy
calc_set:
    LI r8, calcbuf
    CALL assign
    JMP prompt
calc_uso:
    LI r1, s_calc_uso
    CALL u_puts
    JMP code_one
calc_num:
    LI r1, s_calc_num
    CALL u_puts
    JMP code_one
calc_zero:
    LI r1, s_calc_zero
    CALL u_puts
    JMP code_one

do_menor:
    LI r3, 0
    JMP cmp_go
do_mayor:
    LI r3, 1
cmp_go:
    LI r4, calc_op
    SW r3, [r4]
    MOV r1, r10
    CALL num_parse
    CMPI r2, 0
    JNE cmp_uso
    LI r4, calc_a
    SW r0, [r4]
    LB r3, [r1]
    CMPI r3, 0
    JEQ cmp_uso
    CALL num_parse
    CMPI r2, 0
    JNE cmp_uso
    LB r3, [r1]
    CMPI r3, 0
    JNE cmp_uso
    LI r4, calc_a
    LW r5, [r4]
    LI r4, calc_op
    LW r3, [r4]
    CMPI r3, 0
    JNE cmp_gt
    CMP r5, r0
    JLT prompt
    JMP code_one
cmp_gt:
    CMP r5, r0
    JGT prompt
    JMP code_one
cmp_uso:
    LI r1, s_cmp_uso
    CALL u_puts
    LI r2, 2                  ; ni si ni no: la cuenta esta mal escrita
    JMP code_set

; ------------------------------------------------------------
; Bloques: si ORDEN / sino / fin y mientras ORDEN / fin
; ------------------------------------------------------------
; Una condicion es una orden: se cumple si termina con codigo 0 (con "no"
; adelante, si no). Los bloques que se estan ejecutando van en una pila
; (tipo y, para mientras, donde empieza su renglon en el guion). Un si que
; no se cumple, o el sino de uno que si, saltean renglones contando los
; bloques de adentro hasta su sino o su fin.

; keyword: r8 = el renglon -> r0 = 0 nada, 1 si, 2 mientras, 3 sino, 4 fin, y
; r1 = lo que sigue a la palabra. Usa r0 a r4.
keyword:
    LI r1, c_si
    CALL word_is
    CMPI r0, 0
    JEQ kw_t2
    MOV r1, r0
    LI r0, 1
    RET
kw_t2:
    LI r1, c_mientras
    CALL word_is
    CMPI r0, 0
    JEQ kw_t3
    MOV r1, r0
    LI r0, 2
    RET
kw_t3:
    LI r1, c_sino
    CALL word_is
    CMPI r0, 0
    JEQ kw_t4
    MOV r1, r0
    LI r0, 3
    RET
kw_t4:
    LI r1, c_fin
    CALL word_is
    CMPI r0, 0
    JEQ kw_none
    MOV r1, r0
    LI r0, 4
    RET
kw_none:
    LI r0, 0
    RET

; word_is: r8 = texto, r1 = una palabra -> r0 = lo que sigue a la palabra (sin
; los espacios), o 0 si el texto no empieza con esa palabra sola. Usa r1 a r4.
word_is:
    MOV r4, r8
wi_loop:
    LB r2, [r1]
    CMPI r2, 0
    JEQ wi_end
    LB r3, [r4]
    CMP r2, r3
    JNE wi_no
    ADDI r1, r1, 1
    ADDI r4, r4, 1
    JMP wi_loop
wi_end:
    LB r3, [r4]
    CMPI r3, 0
    JEQ wi_yes
    CMPI r3, ' '
    JNE wi_no
wi_space:
    LB r3, [r4]
    CMPI r3, ' '
    JNE wi_yes
    ADDI r4, r4, 1
    JMP wi_space
wi_yes:
    MOV r0, r4
    RET
wi_no:
    LI r0, 0
    RET

; Saltando renglones: solo cuentan las palabras de bloque.
hl_skipping:
    CMPI r0, 1
    JEQ sk_in
    CMPI r0, 2
    JEQ sk_in
    LI r4, skip_nest
    LW r2, [r4]
    CMPI r0, 4
    JEQ sk_fin
    CMPI r0, 3
    JNE prompt
    CMPI r2, 0                ; un sino del mismo nivel: si se salteaba la
    JNE prompt                ; parte del si, desde aca se ejecuta
    CMPI r3, 1
    JNE prompt
    LI r4, skip
    LI r2, 0
    SW r2, [r4]
    LI r1, 1
    LI r2, 0
    CALL blk_push
    JMP prompt
sk_in:
    LI r4, skip_nest
    LW r2, [r4]
    ADDI r2, r2, 1
    SW r2, [r4]
    JMP prompt
sk_fin:
    CMPI r2, 0
    JEQ sk_done
    ADDI r2, r2, -1
    SW r2, [r4]
    JMP prompt
sk_done:
    LI r4, skip
    LI r2, 0
    SW r2, [r4]
    JMP prompt

kw_sino:                      ; termina la parte del si: lo demas se saltea
    CALL blk_top
    CMPI r1, 1
    JNE kw_sino_bad
    CALL blk_pop
    LI r4, skip
    LI r2, 2
    SW r2, [r4]
    LI r4, skip_nest
    LI r2, 0
    SW r2, [r4]
    JMP prompt
kw_sino_bad:
    LI r1, s_sino_bad
    JMP script_fail

kw_fin:
    CALL blk_top
    CMPI r1, 0
    JEQ kw_fin_bad
    MOV r11, r1
    MOV r12, r2
    CALL blk_pop
    CMPI r11, 2               ; el fin de un mientras vuelve a su renglon
    JNE prompt
    LI r1, script_fd
    LW r1, [r1]
    MOV r2, r12
    LI r0, SYS_SEEK
    SYSCALL
    CMPI r0, 0
    JLT kw_fin_seek
    LI r4, script_pos
    SW r12, [r4]
    JMP prompt
kw_fin_bad:
    LI r1, s_fin_bad
    JMP script_fail
kw_fin_seek:
    LI r1, s_seek_bad
    JMP script_fail

kw_typed:
    LI r1, s_kw_typed
    CALL u_puts
    JMP code_one

kw_empty:
    LI r1, s_kw_empty
    JMP script_fail

blk_full:
    LI r1, s_blk_full
    JMP script_fail

; script_fail: muestra el error en r1, corta el guion y deja el codigo en 1.
script_fail:
    CALL u_puts
    CALL script_stop
    JMP code_one

; cond_done: termino la condicion pendiente: abre el bloque o empieza a
; saltear. r0 = 0, o -1 si no entra otro bloque. Usa r0 a r7.
cond_done:
    LI r4, pend
    LW r3, [r4]
    LI r5, 0
    SW r5, [r4]
    LI r4, last_code
    LW r2, [r4]
    CMPI r2, 0
    JNE cd_neg
    LI r5, 1
cd_neg:
    LI r4, pend_neg
    LW r6, [r4]
    CMPI r6, 0
    JEQ cd_eval
    LI r7, 1
    SUB r5, r7, r5
cd_eval:
    CMPI r5, 0
    JEQ cd_false
    MOV r1, r3
    LI r4, pend_pos
    LW r2, [r4]
    JMP blk_push
cd_false:
    LI r2, 1                  ; un si que no se cumple para en su sino o su fin;
    CMPI r3, 1                ; un mientras, en su fin
    JEQ cd_skip
    LI r2, 2
cd_skip:
    LI r4, skip
    SW r2, [r4]
    LI r4, skip_nest
    LI r2, 0
    SW r2, [r4]
    LI r0, 0
    RET

; blk_push: r1 = tipo, r2 = posicion -> r0 = 0, o -1 si ya hay NBLK. Usa r3 a r5.
blk_push:
    LI r4, nblk
    LW r3, [r4]
    CMPI r3, NBLK
    JGE blk_push_full
    ADD r5, r3, r3
    ADD r5, r5, r5
    LI r4, blk_type
    ADD r4, r4, r5
    SW r1, [r4]
    LI r4, blk_pos
    ADD r4, r4, r5
    SW r2, [r4]
    ADDI r3, r3, 1
    LI r4, nblk
    SW r3, [r4]
    LI r0, 0
    RET
blk_push_full:
    LI r0, -1
    RET

; blk_top: r1 = el tipo del bloque de arriba (0 si no hay), r2 = su posicion.
; blk_pop lo saca. Usan r3 a r5.
blk_top:
    LI r1, 0
    LI r4, nblk
    LW r3, [r4]
    CMPI r3, 0
    JEQ blk_top_ret
    ADDI r3, r3, -1
    ADD r5, r3, r3
    ADD r5, r5, r5
    LI r4, blk_type
    ADD r4, r4, r5
    LW r1, [r4]
    LI r4, blk_pos
    ADD r4, r4, r5
    LW r2, [r4]
blk_top_ret:
    RET
blk_pop:
    LI r4, nblk
    LW r3, [r4]
    CMPI r3, 0
    JEQ blk_pop_ret
    ADDI r3, r3, -1
    SW r3, [r4]
blk_pop_ret:
    RET

; script_stop: cierra el guion (si hay uno) y los que lo lanzaron, que
; esperan en frames, y olvida sus bloques, su condicion pendiente y sus
; argumentos. Usa r0, r1, r4 y r5. ss_reset, que solo olvida, usa r1 y r4.
script_stop:
    LI r4, script_fd
    LW r1, [r4]
    CMPI r1, 0
    JLT ss_frames
    LI r0, SYS_CLOSE
    SYSCALL
    LI r4, script_fd
    LI r1, -1
    SW r1, [r4]
ss_frames:                    ; el archivo es lo primero de cada guion guardado
    LI r4, sdepth
    LW r5, [r4]
    CMPI r5, 0
    JEQ ss_reset
    ADDI r5, r5, -1
    SW r5, [r4]
    LI r1, SC_SIZE
    MUL r1, r5, r1
    LI r4, frames
    ADD r4, r4, r1
    LW r1, [r4]
    LI r0, SYS_CLOSE
    SYSCALL
    JMP ss_frames
ss_reset:
    LI r1, 0
    LI r4, nblk
    SW r1, [r4]
    LI r4, skip
    SW r1, [r4]
    LI r4, skip_nest
    SW r1, [r4]
    LI r4, pend
    SW r1, [r4]
    LI r4, sargc
    SW r1, [r4]
    RET

; script_end: el guion que corre llego al final. Si lo lanzo otro guion, ese
; sigue donde estaba, con sus bloques y sus argumentos, y el codigo con que
; termino el de adentro pasa a ser el de su renglon "correr": asi decide el
; si o el mientras que lo tenia de condicion. Usa r0 a r5.
script_end:
    LI r4, sdepth
    LW r5, [r4]
    CMPI r5, 0
    JEQ script_stop
    LI r4, script_fd
    LW r1, [r4]
    LI r0, SYS_CLOSE
    SYSCALL
    LI r4, sdepth
    LW r5, [r4]
    ADDI r5, r5, -1
    SW r5, [r4]
    LI r1, SC_SIZE
    MUL r1, r5, r1
    LI r4, frames
    ADD r1, r4, r1
    LI r2, script_fd
    CALL sc_copy
    LI r4, last_code
    LW r2, [r4]
    LI r4, new_code
    SW r2, [r4]
    LI r4, ran
    LI r2, 1
    SW r2, [r4]
    RET

; sc_copy: copia lo que es de un guion (SC_SIZE bytes) de r1 a r2. Usa r1,
; r2, r3 y r5.
sc_copy:
    LI r5, SC_SIZE
sc_copy_loop:
    LW r3, [r1]
    SW r3, [r2]
    ADDI r1, r1, 4
    ADDI r2, r2, 4
    ADDI r5, r5, -4
    CMPI r5, 0
    JNE sc_copy_loop
    RET

; ------------------------------------------------------------
; Guiones
; ------------------------------------------------------------
; Lee del guion el renglon que sigue. No muestra el indicador ni el
; renglon. Al llegar al final cierra el archivo y vuelve el teclado.
script_line:
    LI r0, SYS_INTR           ; con Ctrl+C se corta el guion entero
    SYSCALL
    CMPI r0, 0
    JNE sl_intr
    LI r4, script_pos         ; donde empieza el renglon, por si es un mientras
    LW r2, [r4]
    LI r4, line_pos
    SW r2, [r4]
    LI r8, linebuf
    LI r9, 0
    LI r10, 0                 ; r10 = 1 si el renglon no entra
sl_read:
    LI r1, script_fd
    LW r1, [r1]
    LI r2, chbuf
    LI r3, 1
    LI r0, SYS_READ
    SYSCALL
    CMPI r0, 1
    JNE sl_eof
    LI r4, script_pos
    LW r2, [r4]
    ADDI r2, r2, 1
    SW r2, [r4]
    LI r2, chbuf
    LB r2, [r2]
    CMPI r2, 10
    JEQ sl_end
    CMPI r2, 32               ; lo mismo que no deja pasar el teclado
    JLT sl_read
    CMPI r2, 127
    JGE sl_read
    CMPI r9, LINE_MAX
    JGE sl_over
    ADD r3, r8, r9
    SB r2, [r3]
    ADDI r9, r9, 1
    JMP sl_read
sl_over:
    LI r10, 1
    JMP sl_read
sl_eof:                       ; si el ultimo renglon no tiene \n, se ejecuta y el
    CMPI r9, 0                ; archivo se cierra a la vuelta siguiente (un fin
    JNE sl_end                ; de mientras todavia puede volver atras)
    CMPI r10, 0
    JNE sl_end
    LI r4, nblk               ; termino el guion: no puede quedar un bloque abierto
    LW r2, [r4]
    LI r4, skip
    LW r3, [r4]
    OR r2, r2, r3
    CMPI r2, 0
    JNE sl_open
    CALL script_end
    JMP prompt
sl_open:
    LI r1, s_sc_open
    JMP script_fail
sl_intr:
    LI r1, s_sc_intr
    CALL u_puts
    CALL script_stop
    LI r2, 130
    JMP code_set
sl_end:
    ADD r2, r8, r9
    LI r3, 0
    SB r3, [r2]
    CMPI r10, 0
    JNE sl_long
    CMPI r9, 0
    JEQ prompt
    JMP have_line
sl_long:                      ; un renglon cortado seria otra orden: no se ejecuta
    LI r4, skip
    LW r2, [r4]
    CMPI r2, 0
    JNE prompt
    LI r1, s_sc_long
    CALL u_puts
    JMP prompt

; correr desde un guion: el que lo lanza espera en frames, con su archivo
; abierto, y sigue cuando el de adentro termina. Un error que corta un guion
; (o Ctrl+C) los corta a todos.
do_correr:
    MOV r1, r10               ; correr ARCHIVO ARGS: los ARGS son $1..$9
    CALL u_split
    MOV r11, r0
    LI r4, script_fd          ; desde un guion tiene que quedar lugar donde guardarlo
    LW r4, [r4]
    CMPI r4, 0
    JLT correr_open
    LI r4, sdepth
    LW r4, [r4]
    CMPI r4, NSCR-1
    JGE correr_deep
correr_open:
    MOV r1, r10
    LI r2, 0
    LI r0, SYS_OPEN
    SYSCALL
    CMPI r0, 0
    JLT correr_missing
    MOV r12, r0
    LI r4, script_fd
    LW r4, [r4]
    CMPI r4, 0
    JLT correr_first
    LI r4, sdepth
    LW r5, [r4]
    ADDI r3, r5, 1
    SW r3, [r4]
    LI r2, SC_SIZE
    MUL r2, r5, r2
    LI r4, frames
    ADD r2, r4, r2
    LI r1, script_fd
    CALL sc_copy
    JMP correr_enter
correr_first:                 ; desde el teclado: un Ctrl+C de antes no lo corta.
    LI r0, SYS_INTR           ; Desde un guion no se borra: ese Ctrl+C es para
    SYSCALL                   ; cortar el guion que ya estaba corriendo
correr_enter:
    LI r4, script_fd
    SW r12, [r4]
    CALL ss_reset
    LI r4, script_pos
    LI r2, 0
    SW r2, [r4]
    MOV r1, r11
    LI r2, sargs
    CALL copy
    LI r5, sargs              ; corta los argumentos en palabras
    LI r6, 0
ca_word:
    LB r2, [r5]
    CMPI r2, ' '
    JNE ca_start
    ADDI r5, r5, 1
    JMP ca_word
ca_start:
    CMPI r2, 0
    JEQ ca_done
    CMPI r6, 9
    JGE ca_done
    ADD r4, r6, r6
    ADD r4, r4, r4
    LI r3, sargv
    ADD r3, r3, r4
    SW r5, [r3]
    ADDI r6, r6, 1
ca_scan:
    LB r2, [r5]
    CMPI r2, 0
    JEQ ca_done
    CMPI r2, ' '
    JEQ ca_cut
    ADDI r5, r5, 1
    JMP ca_scan
ca_cut:
    LI r2, 0
    SB r2, [r5]
    ADDI r5, r5, 1
    JMP ca_word
ca_done:
    LI r4, sargc
    SW r6, [r4]
    JMP prompt
correr_deep:
    LI r1, s_sc_deep
    CALL u_puts
    JMP code_one
correr_missing:
    LI r1, s_sc_missing
    CALL u_puts
    JMP code_one

; ------------------------------------------------------------
; Variables
; ------------------------------------------------------------
; expand: copia la linea en r10 a expbuf pegando las variables y marcando lo que
; esta entre comillas o despues de una barra invertida. Las comillas se
; copian (los programas las siguen recibiendo); la barra invertida no.
; Devuelve 0, o -1 si la linea no entra. Usa r0 a r7 y r10 a r13.
expand:                       ; r10 = de donde lee
    LI r11, expbuf            ; r11 = donde escribe
    LI r12, 0                 ; r12 = 1 entre comillas
    LI r13, 0                 ; r13 = cuanto lleva escrito
ex_loop:
    LB r2, [r10]
    CMPI r2, 0
    JEQ ex_end
    CMPI r2, '"'
    JNE ex_bs
    LI r3, 1
    SUB r12, r3, r12
    JMP ex_put
ex_bs:
    CMPI r2, 92               ; barra invertida
    JNE ex_quoted
    LB r3, [r10+1]
    CMPI r3, '|'
    JEQ ex_esc
    CMPI r3, '<'
    JEQ ex_esc
    CMPI r3, '>'
    JEQ ex_esc
    CMPI r3, '$'
    JEQ ex_esc
    CMPI r3, '"'
    JEQ ex_esc
    CMPI r3, 92
    JEQ ex_esc
    JMP ex_put
ex_esc:
    ADDI r10, r10, 1
    ADDI r2, r3, 128
    JMP ex_put
ex_quoted:
    CMPI r12, 0
    JEQ ex_var
    CMPI r2, '|'
    JEQ ex_mark
    CMPI r2, '<'
    JEQ ex_mark
    CMPI r2, '>'
    JEQ ex_mark
    CMPI r2, '$'
    JEQ ex_mark
    JMP ex_put
ex_mark:
    ADDI r2, r2, 128
    JMP ex_put
ex_var:
    CMPI r2, '$'
    JNE ex_put
    ADDI r4, r10, 1           ; r4 = el nombre, r5 = su largo
    LI r5, 0
    LB r2, [r4]
    CMPI r2, '?'              ; $? es el codigo de la ultima orden
    JEQ ex_code
    CMPI r2, '1'              ; $1..$9, en un guion, sus argumentos
    JLT ex_digit
    CMPI r2, '9'
    JGT ex_digit
    LI r3, script_fd
    LW r3, [r3]
    CMPI r3, 0
    JLT ex_lit
    ADDI r10, r10, 2
    ADDI r2, r2, -49
    LI r3, sargc
    LW r3, [r3]
    CMP r2, r3
    JGE ex_loop               ; uno que no le pasaron no pega nada
    ADD r2, r2, r2
    ADD r2, r2, r2
    LI r3, sargv
    ADD r3, r3, r2
    LW r4, [r3]
    JMP ex_val
ex_code:
    ADDI r10, r10, 2
    LI r3, last_code
    LW r3, [r3]
    LI r4, numbuf+4
    LI r5, 0
    SB r5, [r4]
    LI r6, 10
ex_code_digit:
    ADDI r4, r4, -1
    MOD r5, r3, r6
    ADDI r5, r5, '0'
    SB r5, [r4]
    DIV r3, r3, r6
    CMPI r3, 0
    JNE ex_code_digit
    JMP ex_val
ex_digit:                     ; un nombre no empieza con un numero
    CMPI r2, '0'
    JLT ex_name
    CMPI r2, '9'
    JLE ex_lit
ex_name:
    ADD r6, r4, r5
    LB r2, [r6]
    CALL name_char
    CMPI r0, 0
    JEQ ex_named
    ADDI r5, r5, 1
    JMP ex_name
ex_named:
    CMPI r5, 0
    JNE ex_look
ex_lit:
    LI r2, '$'                ; un signo suelto queda como esta
    JMP ex_put
ex_look:
    MOV r1, r4
    MOV r2, r5
    ADD r10, r4, r5           ; sigue despues del nombre
    CALL var_find
    CMPI r0, 0
    JEQ ex_loop               ; una variable que no existe no pega nada
    ADDI r4, r0, VNAME
ex_val:
    LB r2, [r4]
    CMPI r2, 0
    JEQ ex_loop
    CMPI r13, LINE_MAX
    JGE ex_long
    SB r2, [r11]
    ADDI r11, r11, 1
    ADDI r13, r13, 1
    ADDI r4, r4, 1
    JMP ex_val
ex_put:
    CMPI r13, LINE_MAX
    JGE ex_long
    SB r2, [r11]
    ADDI r11, r11, 1
    ADDI r13, r13, 1
    ADDI r10, r10, 1
    JMP ex_loop
ex_end:
    LI r3, 0
    SB r3, [r11]
    LI r0, 0
    RET
ex_long:
    LI r0, -1
    RET

; name_char: r0 = 1 si r2 puede ir en el nombre de una variable. Conserva r2.
name_char:
    LI r0, 1
    CMPI r2, '_'
    JEQ nc_ret
    CMPI r2, '0'
    JLT nc_no
    CMPI r2, '9'
    JLE nc_ret
    CMPI r2, 'A'
    JLT nc_no
    CMPI r2, 'Z'
    JLE nc_ret
    CMPI r2, 'a'
    JLT nc_no
    CMPI r2, 'z'
    JLE nc_ret
nc_no:
    LI r0, 0
nc_ret:
    RET

; var_find: r1 = nombre, r2 = su largo -> r0 = la variable, o 0. Usa r3 a r7.
var_find:
    LI r0, 0
    CMPI r2, VNAME
    JGE vf_ret
    LI r4, vars
    LI r5, NVAR
vf_slot:
    LB r3, [r4]
    CMPI r3, 0
    JEQ vf_next
    LI r6, 0
vf_cmp:
    CMP r6, r2
    JGE vf_tail
    ADD r7, r1, r6
    LB r7, [r7]
    ADD r3, r4, r6
    LB r3, [r3]
    CMP r7, r3
    JNE vf_next
    ADDI r6, r6, 1
    JMP vf_cmp
vf_tail:
    ADD r3, r4, r6
    LB r3, [r3]
    CMPI r3, 0
    JNE vf_next
    MOV r0, r4
    RET
vf_next:
    ADDI r4, r4, VAR_SIZE
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE vf_slot
vf_ret:
    RET

; assign: si la linea en r8 es NOMBRE=TEXTO guarda la variable (sin texto,
; la borra) y devuelve 1; si no, devuelve 0. Usa r0 a r7 y r10 a r13.
assign:
    LB r2, [r8]
    CMPI r2, '0'
    JLT as_scan
    CMPI r2, '9'
    JLE as_no
as_scan:
    LI r10, 0                 ; r10 = largo del nombre
as_name:
    ADD r4, r8, r10
    LB r2, [r4]
    CALL name_char
    CMPI r0, 0
    JEQ as_named
    ADDI r10, r10, 1
    JMP as_name
as_named:
    CMPI r10, 0
    JEQ as_no
    CMPI r2, '='
    JNE as_no
    CMPI r10, VNAME
    JGE as_bad_name
    ADD r11, r8, r10
    ADDI r11, r11, 1          ; r11 = el texto
    MOV r1, r11
    CALL unmark
    MOV r1, r11
    CALL u_strlen
    MOV r13, r0               ; r13 = su largo
    CMPI r13, VVAL
    JGE as_bad_val
    MOV r1, r8
    MOV r2, r10
    CALL var_find
    MOV r12, r0               ; r12 = la variable, si ya estaba
    CMPI r13, 0
    JNE as_set
    CMPI r12, 0
    JEQ as_yes
    LI r3, 0
    SB r3, [r12]
    JMP as_yes
as_set:
    CMPI r12, 0
    JNE as_write
    LI r12, vars
    LI r5, NVAR
as_free:
    LB r3, [r12]
    CMPI r3, 0
    JEQ as_write
    ADDI r12, r12, VAR_SIZE
    ADDI r5, r5, -1
    CMPI r5, 0
    JNE as_free
    LI r1, s_var_full
    CALL u_puts
    CALL code_mark
    JMP as_yes
as_write:
    LI r4, 0
as_wname:
    CMP r4, r10
    JGE as_wname_end
    ADD r5, r8, r4
    LB r3, [r5]
    ADD r5, r12, r4
    SB r3, [r5]
    ADDI r4, r4, 1
    JMP as_wname
as_wname_end:
    ADD r5, r12, r4
    LI r3, 0
    SB r3, [r5]
    MOV r1, r11
    ADDI r2, r12, VNAME
    CALL copy
as_yes:
    CALL env_sync             ; los programas que se lancen heredan las variables
    LI r0, 1
    RET
as_no:
    LI r0, 0
    RET
as_bad_name:
    LI r1, s_var_name
    CALL u_puts
    CALL code_mark
    JMP as_yes
as_bad_val:
    LI r1, s_var_val
    CALL u_puts
    CALL code_mark
    JMP as_yes

; env_load: carga como variables propias las que heredo del que la lanzo
; (una shell abierta con como tiene las de la shell de la que salio). Usa r0 a r7.
env_load:
    LI r1, 0
    LI r2, envbuf
    LI r0, SYS_GETENV
    SYSCALL
    CMPI r0, 0
    JNE el_ret
    LI r4, envbuf
    LI r5, vars
    LI r7, NVAR
el_entry:
    LB r2, [r4]
    CMPI r2, 0
    JEQ el_ret
    CMPI r7, 0
    JEQ el_ret
    LI r6, 0
el_name:
    LB r2, [r4]
    CMPI r2, 0
    JEQ el_bad
    CMPI r2, '='
    JEQ el_value
    CMPI r6, VNAME-1
    JGE el_bad
    ADD r3, r5, r6
    SB r2, [r3]
    ADDI r6, r6, 1
    ADDI r4, r4, 1
    JMP el_name
el_value:
    CMPI r6, 0
    JEQ el_bad
    ADD r3, r5, r6
    LI r2, 0
    SB r2, [r3]
    ADDI r4, r4, 1
    LI r6, 0
el_val:
    LB r2, [r4]
    CMPI r2, 0
    JEQ el_vend
    CMPI r6, VVAL-1
    JGE el_vend
    ADDI r3, r5, VNAME
    ADD r3, r3, r6
    SB r2, [r3]
    ADDI r6, r6, 1
    ADDI r4, r4, 1
    JMP el_val
el_vend:
    ADDI r3, r5, VNAME
    ADD r3, r3, r6
    LI r2, 0
    SB r2, [r3]
    ADDI r5, r5, VAR_SIZE
    ADDI r7, r7, -1
    JMP el_skip
el_bad:                       ; uno que no se entiende no se carga
    LI r2, 0
    SB r2, [r5]
el_skip:
    LB r2, [r4]
    ADDI r4, r4, 1
    CMPI r2, 0
    JNE el_skip
    JMP el_entry
el_ret:
    RET

; env_sync: le pasa al kernel las variables ("NOMBRE=VALOR", una atras de
; otra): son las que heredan los programas que lanza. Usa r0 a r7.
env_sync:
    LI r6, envbuf
    LI r5, vars
    LI r7, NVAR
es_slot:
    LB r2, [r5]
    CMPI r2, 0
    JEQ es_next
    MOV r1, r5
    MOV r2, r6
    CALL copy
    LI r3, '='
    SB r3, [r2]
    ADDI r2, r2, 1
    ADDI r1, r5, VNAME
    CALL copy
    ADDI r6, r2, 1
es_next:
    ADDI r5, r5, VAR_SIZE
    ADDI r7, r7, -1
    CMPI r7, 0
    JNE es_slot
    LI r3, 0
    SB r3, [r6]
    LI r1, envbuf
    LI r2, ENV_SIZE
    LI r0, SYS_SETENV
    SYSCALL
    RET

do_vars:
    LI r11, vars
    LI r12, NVAR
dv_loop:
    LB r2, [r11]
    CMPI r2, 0
    JEQ dv_next
    MOV r1, r11
    CALL u_puts
    LI r1, '='
    CALL u_putc
    ADDI r1, r11, VNAME
    CALL u_puts
    LI r1, 10
    CALL u_putc
dv_next:
    ADDI r11, r11, VAR_SIZE
    ADDI r12, r12, -1
    CMPI r12, 0
    JNE dv_loop
    JMP prompt

; unmark: saca el bit alto de los signos protegidos del texto en r1. Usa r2.
unmark:
    LB r2, [r1]
    CMPI r2, 0
    JEQ um_ret
    CMPI r2, 128
    JLT um_next
    ADDI r2, r2, -128
    SB r2, [r1]
um_next:
    ADDI r1, r1, 1
    JMP unmark
um_ret:
    RET

; copy: copia el texto en r1 a r2, con su 0. Deja r2 en ese 0. Usa r3.
copy:
    LB r3, [r1]
    SB r3, [r2]
    CMPI r3, 0
    JEQ copy_ret
    ADDI r1, r1, 1
    ADDI r2, r2, 1
    JMP copy
copy_ret:
    RET

; ------------------------------------------------------------
; Tuberias
; ------------------------------------------------------------
; Parte la linea en las barras (r11 = cuantos programas), crea una tuberia
; entre cada par de vecinos (r12 = cuantas), lanza los programas, suelta
; las tuberias y espera a que terminen todos.
;
; Antes saca de la linea las redirecciones ("< ARCHIVO" y "> ARCHIVO", en
; cualquier lugar) y las deja como un programa mas en cada punta:
; "cat ARCHIVO" adelante y "guardar -s ARCHIVO" atras ("guardar -a" si
; es ">> ARCHIVO", que agrega al final).
pipeline:
    LI r3, 0
    LI r4, in_name
    SB r3, [r4]
    LI r4, out_name
    SB r3, [r4]
    LI r4, out_app
    SW r3, [r4]
    MOV r12, r8
rd_scan:
    LB r2, [r12]
    CMPI r2, 0
    JEQ rd_done
    LI r13, in_name           ; r13 = donde va el nombre
    CMPI r2, '<'
    JEQ rd_take
    LI r13, out_name
    CMPI r2, '>'
    JEQ rd_take
    ADDI r12, r12, 1
    JMP rd_scan
rd_take:
    LB r3, [r13]
    CMPI r3, 0
    JNE rd_twice
    LI r3, ' '                ; lo que se saca queda en blanco
    SB r3, [r12]
    ADDI r12, r12, 1
    CMPI r2, '>'              ; dos seguidos: agrega al final
    JNE rd_space
    LB r2, [r12]
    CMPI r2, '>'
    JNE rd_space
    SB r3, [r12]
    ADDI r12, r12, 1
    LI r4, out_app
    LI r3, 1
    SW r3, [r4]
rd_space:
    LB r2, [r12]
    CMPI r2, ' '
    JNE rd_name
    ADDI r12, r12, 1
    JMP rd_space
rd_name:
    LI r5, 0
rd_copy:
    LB r2, [r12]
    CMPI r2, 0
    JEQ rd_named
    CMPI r2, ' '
    JEQ rd_named
    CMPI r2, '|'
    JEQ rd_named
    CMPI r2, '<'
    JEQ rd_named
    CMPI r2, '>'
    JEQ rd_named
    CMPI r2, 128
    JLT rd_plain
    ADDI r2, r2, -128
rd_plain:
    SB r2, [r13]
    ADDI r13, r13, 1
    ADDI r5, r5, 1
    LI r3, ' '
    SB r3, [r12]
    ADDI r12, r12, 1
    JMP rd_copy
rd_named:
    LI r3, 0
    SB r3, [r13]
    CMPI r5, 0
    JEQ rd_noname
    JMP rd_scan
rd_twice:
    LI r1, s_rd_twice
    CALL u_puts
    JMP code_one
rd_noname:
    LI r1, s_rd_noname
    CALL u_puts
    JMP code_one
rd_missing:
    LI r1, s_rd_missing
    CALL u_puts
    JMP code_one
rd_done:
    LI r11, 0
    LI r4, in_name
    LB r2, [r4]
    CMPI r2, 0
    JEQ pl_begin
    LI r1, in_name            ; si no se puede leer se avisa aca: si no, el
    LI r2, 0                  ; mensaje de cat le llegaria al programa
    LI r0, SYS_OPEN
    SYSCALL
    CMPI r0, 0
    JLT rd_missing
    MOV r1, r0
    LI r0, SYS_CLOSE
    SYSCALL
    LI r1, s_in_cmd
    LI r2, in_cmd
    CALL copy
    LI r1, in_name
    CALL copy
    LI r3, stages
    LI r4, in_cmd
    SW r4, [r3]
    LI r11, 1
pl_begin:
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

    LI r4, out_name
    LB r2, [r4]
    CMPI r2, 0
    JEQ pl_marks
    CMPI r11, NSTAGE
    JGE pl_many
    LI r1, s_out_cmd
    LI r4, out_app
    LW r4, [r4]
    CMPI r4, 0
    JEQ pl_out_cmd
    LI r1, s_app_cmd
pl_out_cmd:
    LI r2, out_cmd
    CALL copy
    LI r1, out_name
    CALL copy
    MOV r4, r11
    ADD r4, r4, r4
    ADD r4, r4, r4
    LI r3, stages
    ADD r3, r3, r4
    LI r5, out_cmd
    SW r5, [r3]
    ADDI r11, r11, 1
pl_marks:
    LI r13, 0                 ; los signos protegidos vuelven a ser letras comunes
pl_mark:
    CMP r13, r11
    JGE pl_marked
    MOV r4, r13
    ADD r4, r4, r4
    ADD r4, r4, r4
    LI r3, stages
    ADD r3, r3, r4
    LW r1, [r3]
    CALL unmark
    ADDI r13, r13, 1
    JMP pl_mark
pl_marked:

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
    JGE pl_code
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

pl_code:                      ; el codigo de la tuberia es el del ultimo programa
    ADDI r4, r11, -1
    ADD r4, r4, r4
    ADD r4, r4, r4
    LI r5, pids
    ADD r5, r5, r4
    LW r1, [r5]
    LI r0, SYS_CHILD
    SYSCALL
    CMPI r0, 0
    JLT prompt
    MOV r2, r0
    JMP code_set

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
    JMP code_one

pl_nopipe:
    CALL pl_close
    LI r1, s_pl_pipes
    CALL u_puts
    JMP code_one

pl_empty:
    LI r1, s_pl_empty
    CALL u_puts
    JMP code_one

pl_many:
    LI r1, s_pl_many
    CALL u_puts
    JMP code_one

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

do_salir:
    LI r1, who
    LB r2, [r1]
    CMPI r2, 0
    JEQ salir_no
    CALL script_stop          ; si la orden vino de un guion, se lo cierra
salir_go:
    LI r0, SYS_EXIT
    SYSCALL
salir_no:
    LI r1, s_salir_no
    CALL u_puts
    JMP code_one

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
    JMP code_one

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
    JMP code_one

.include "os/lib/ulib.inc"

c_ayuda:  .asciz "ayuda"
c_ps:     .asciz "ps"
c_mem:    .asciz "mem"
c_tics:   .asciz "tics"
c_bg:     .asciz "bg"
c_matar:  .asciz "matar"
c_cd:     .asciz "cd"
c_vars:   .asciz "vars"
c_correr: .asciz "correr"
c_salir:  .asciz "salir"
c_existe: .asciz "existe"
c_historial: .asciz "historial"
s_two:    .asciz "  "
c_igual:  .asciz "igual"
c_calc:   .asciz "calc"
c_menor:  .asciz "menor"
c_mayor:  .asciz "mayor"
s_intmin: .asciz "2147483648"
s_calc_uso:  .asciz "uso: calc NOMBRE A OP B, con OP + - * / o %: calc i $i + 1\n"
s_calc_num:  .asciz "calc: eso no es un numero entero\n"
s_calc_zero: .asciz "calc: no se puede dividir por cero\n"
s_cmp_uso:   .asciz "uso: menor A B, o mayor A B, con numeros enteros\n"
c_si:     .asciz "si"
c_sino:   .asciz "sino"
c_fin:    .asciz "fin"
c_mientras: .asciz "mientras"
c_no:     .asciz "no"
s_existe_uso: .asciz "uso: existe RUTA (para un si o un mientras)\n"
s_kw_typed: .asciz "si, sino, mientras y fin van en un guion: escribilo en un archivo y correr ARCHIVO\n"
s_kw_empty: .asciz "correr: falta la orden despues de si o mientras\n"
s_sino_bad: .asciz "correr: un sino sin su si\n"
s_fin_bad:  .asciz "correr: un fin sin su si ni su mientras\n"
s_blk_full: .asciz "correr: hay mas de 8 bloques uno adentro de otro\n"
s_seek_bad: .asciz "correr: no se pudo volver al mientras\n"
s_sc_open:  .asciz "correr: falta un fin\n"
s_sc_intr:  .asciz "correr: cortado con Ctrl+C\n"
c_entrar: .asciz "entrar"
s_claves: .asciz "/claves"
s_no_login: .asciz "no se pudo correr entrar: la maquina pide usuario y clave y no hay con que\n"
s_gt:     .asciz "> "
s_salir_no: .asciz "salir: esta es la primera shell, no hay adonde volver\n"
s_in_cmd:  .asciz "cat "
s_out_cmd: .asciz "guardar -s "
s_app_cmd: .asciz "guardar -a "
s_key_long:   .asciz "la linea pasa de 62 letras y no se ejecuta\n"
s_long:       .asciz "con las variables pegadas la linea pasa de 62 letras\n"
s_var_name:   .asciz "el nombre de una variable lleva hasta 15 letras\n"
s_var_val:    .asciz "una variable guarda hasta 47 letras\n"
s_var_full:   .asciz "no quedan variables libres (hasta 8); NOMBRE= borra una\n"
s_rd_twice:   .asciz "una linea lleva un solo < y un solo >\n"
s_rd_noname:  .asciz "falta el archivo despues de < o >\n"
s_rd_missing: .asciz "no existe ese archivo\n"
s_sc_deep:    .asciz "correr: hay mas de 4 guiones uno adentro de otro\n"
s_sc_missing: .asciz "correr: no existe ese archivo\n"
s_sc_long:    .asciz "correr: un renglon pasa de 62 letras y no se ejecuta\n"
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
s_pl_empty:  .asciz "falta un programa a un lado de la barra o de la flecha\n"
s_pl_many:   .asciz "una tuberia admite hasta 4 programas, contando < y >\n"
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
    .ascii "  vars        muestra las variables\n"
    .ascii "  correr ARCHIVO [ARGS]   ejecuta los renglones de un archivo; $1..$9 son los ARGS\n"
    .ascii "  En un guion: si ORDEN ... sino ... fin, mientras ORDEN ... fin (si no ORDEN)\n"
    .ascii "  existe RUTA, igual A B   para las condiciones; $? es el codigo de la ultima orden\n"
    .ascii "  calc NOMBRE A OP B   guarda una cuenta en una variable: calc i $i + 1 (+ - * / %)\n"
    .ascii "  menor A B, mayor A B   comparan dos numeros, para un si o un mientras\n"
    .ascii "  salir       termina una shell abierta con como, o la sesion\n"
    .ascii "  historial   las ultimas 16 ordenes (flecha arriba y abajo las traen de vuelta)\n"
    .ascii "  Tab completa el nombre de una orden o de un archivo que se empezo a escribir\n"
    .ascii "Cualquier otra palabra ejecuta el programa del disco con ese nombre:\n"
    .ascii "  ls [CARPETA]       archivos y carpetas de donde estas\n"
    .ascii "  cat ARCHIVO        muestra un archivo\n"
    .ascii "  escribir ARCHIVO TEXTO\n"
    .ascii "  cp ORIGEN DESTINO  copia un archivo\n"
    .ascii "  rm ARCHIVO         borra un archivo o una carpeta vacia; rm -r, con todo\n"
    .ascii "  mkdir CARPETA      crea una carpeta\n"
    .ascii "  mv ORIGEN DESTINO  cambia el nombre, o muda un archivo a una carpeta\n"
    .ascii "  proteger ARCHIVO   lo deja de solo lectura (proteger -n le saca la marca)\n"
    .ascii "  fecha [ARCHIVO]    la fecha y la hora, o cuando cambio ese archivo\n"
    .ascii "  ln ARCHIVO NOMBRE  le da otro nombre al mismo archivo (no es una copia)\n"
    .ascii "  ln -s DESTINO NOMBRE   un enlace por ruta: NOMBRE lleva a DESTINO\n"
    .ascii "Donde va un archivo puede ir una ruta: cat docs/nota, cp nota /docs/copia\n"
    .ascii "  usuario [NOMBRE]   crea un usuario, o los muestra;  quien  dice cual sos\n"
    .ascii "  como USUARIO [ORDEN]   abre una shell de ese usuario, o corre esa orden\n"
    .ascii "  clave [USUARIO]    pone o cambia una clave; con la del sistema, se pide al arrancar\n"
    .ascii "  dueno ARCHIVO [USUARIO]   de quien es, o se lo da a otro (solo el sistema)\n"
    .ascii "  permiso ARCHIVO comun|privado|compartido|grupo   que pueden hacerle los demas\n"
    .ascii "  grupo [USUARIO [GRUPO]]   en que grupo esta cada uno, o lo pone en uno\n"
    .ascii "  entorno [NOMBRE]   las variables, que heredan los programas que se lanzan\n"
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
    .ascii "Redireccion: hola > saludo guarda lo que escribe; wc < saludo se lo da a leer\n"
    .ascii "  hola >> saludo     lo agrega al final de lo que el archivo ya tiene\n"
    .ascii "Variables: d=docs/nota guarda un texto y $d lo pega: cat $d\n"
    .ascii "  \\> o \">\" pasan el signo tal cual: bd ver gente donde edad \\> 30\n"
    .ascii "Juegos (flechas o WASD, espacio, Esc sale):\n"
    .ascii "  tero               un tero junta huevos y esquiva zorros\n"
    .ascii "Red (la otra maquina es la 2):\n"
    .ascii "  navegador 2/       navegador web; navegador solo dice como se usa\n"
    .ascii "  bg servidor        servidor web: entrega los archivos del disco\n"
    .asciz "Ctrl+C corta el programa en primer plano.\n"

linebuf: .space 64
expbuf:  .space 64            ; la linea con las variables pegadas
cwdbuf:  .space 64
who:     .space 16
lockbuf: .space 256
in_name:  .space 64           ; el archivo de "<" y el de ">"
out_name: .space 64
in_cmd:   .space 72           ; "cat ARCHIVO" y "guardar -s ARCHIVO"
out_cmd:  .space 80
chbuf:    .space 4
.align 4
out_app:   .word 0            ; la redireccion de salida es ">>"
last_code: .word 0            ; $?: el codigo de salida de la ultima orden
new_code:  .word 0            ; el de la orden que esta corriendo
ran:       .word 0            ; 1 si corrio una orden desde el ultimo indicador
; Lo que es del guion que esta corriendo: SC_SIZE bytes seguidos, de script_fd
; a sargs. Cuando un guion corre otro, todo esto se copia a frames y vuelve
; cuando el de adentro termina. Lo que se agregue aca va tambien en SC_SIZE.
script_fd: .word -1           ; el guion que se esta corriendo, o -1
pend:      .word 0            ; condicion que se esta evaluando: 1 si, 2 mientras
pend_neg:  .word 0            ; 1 si tenia "no" adelante
pend_pos:  .word 0            ; donde empieza su renglon en el guion
skip:      .word 0            ; saltando: 1 hasta el sino o el fin, 2 hasta el fin
skip_nest: .word 0            ; bloques abiertos adentro de lo que se saltea
nblk:      .word 0
blk_type:  .space NBLK*4      ; 1 si, 2 mientras
blk_pos:   .space NBLK*4
script_pos: .word 0           ; bytes leidos del guion
line_pos:  .word 0            ; donde empieza el renglon que se esta ejecutando
sargc:     .word 0            ; argumentos del guion
sargv:     .space 9*4
sargs:     .space 64
sdepth:    .word 0            ; guiones de afuera que esperan en frames
frames:    .space (NSCR-1)*SC_SIZE
numbuf:    .space 8
calc_a:    .word 0            ; calc, menor y mayor: el primer numero
calc_op:   .word 0            ; y la cuenta
calcnum:   .space 12
calcbuf:   .space 84          ; "NOMBRE=RESULTADO"
tabq:      .word 0            ; Tab: lo que falta escribir de lo que completo, o 0
tabcmd:    .word 0            ; la palabra es una orden (1), va atras de una barra (2), o no
tabplen:   .word 0            ; cuantas letras del nombre estan escritas
tabn:      .word 0            ; cuantos nombres coinciden
tabkind:   .word 0            ; 2 si el primero que coincide es una carpeta
tabpre:    .space 20          ; lo escrito del nombre
tabbuf:    .space 24          ; lo que tienen en comun los que coinciden
tabent:    .space 24          ; una entrada de SYS_READDIR
tabdir:    .space 64          ; la carpeta donde se busca
tab_cmds:  .word c_ayuda, c_ps, c_mem, c_tics, c_bg, c_matar, c_cd, c_vars, c_correr, c_salir
           .word c_existe, c_historial, c_igual, c_calc, c_menor, c_mayor, 0
hpos:      .word 0            ; historial: cuantas para atras se esta mirando
hhead:     .word 0            ; donde va la proxima orden
hcount:    .word 0            ; cuantas hay
hist:      .space NHIST*64
envbuf:    .space ENV_SIZE
vars:    .space NVAR*VAR_SIZE ; nombre[16] y texto[48]; libre si el nombre esta vacio
.align 4
stages:  .space NSTAGE*4      ; donde empieza cada programa de la tuberia
pipes:   .space NSTAGE*4      ; las tuberias creadas
pids:    .space NSTAGE*4      ; y los procesos
