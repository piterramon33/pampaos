; idle: corre cuando no hay ningun otro proceso listo.
; WFI detiene el procesador hasta la proxima interrupcion.
loop:
    WFI
    JMP loop
