/*
 * holder — crea /dev/rfcommN con la sesión RFCOMM ya conectada al ELM327,
 * SIN root (a diferencia de `sudo rfcomm bind`).
 *
 * Uso:  ./holder <MAC> [canal=1] [dev_id=0]
 * Wrapper recomendado: ../../scripts/obd-bt.sh (despierta el adaptador,
 * compila este archivo si hace falta y verifica el resultado).
 *
 * ── Cómo funciona ────────────────────────────────────────────────────────
 * 1. Abre un socket RFCOMM y conecta al canal SPP del adaptador (normalmente 1).
 * 2. ioctl(RFCOMMCREATEDEV) con flags = REUSE_DLC|RELEASE_ONHUP (=3): el
 *    kernel transfiere el DLC —y con él la sesión viva con el adaptador— al
 *    dispositivo tty y desconecta el socket a propósito (sk_state=BT_CLOSED).
 *    El proceso puede salir: /dev/rfcommN queda con el DLC conectado hasta que
 *    un proceso abra y cierre el tty (RELEASE_ONHUP lo destruye entonces).
 * 3. El nodo lo crea devtmpfs: root:dialout, modo 660. El usuario solo
 *    necesita pertenecer al grupo `dialout` (estándar en Debian/Ubuntu para
 *    puertos serie).
 *
 * Sin CAP_NET_ADMIN, los flags DEBEN ser exactamente REUSE_DLC|RELEASE_ONHUP
 * (3): cualquier otro valor recibe EPERM (esa es la causa del «Operation not
 * permitted» de `rfcomm bind`, que usa flags=0).
 *
 * ── PARTICULARIDAD DEL KERNEL ≥ 6.10 (causa del «Invalid argument») ──────
 * El layout de `struct sockaddr_rc` CAMBIÓ: ahora es
 *     { sa_family_t rc_family;  bdaddr_t rc_bdaddr;  u8 rc_channel; }
 * es decir, la MAC (6 bytes, little-endian) va en el offset 2 y el canal en
 * el offset 8 — AL REVÉS que el layout histórico { family, channel, bdaddr }.
 * Con el layout viejo el kernel lee rc_channel=0 y rechaza connect() con
 * EINVAL de inmediato. CPython y BlueZ ≥ 5.7x ya usan el layout nuevo;
 * los programas más antiguos no. Ver include/net/bluetooth/rfcomm.h en el
 * kernel y net/bluetooth/rfcomm/sock.c (rfcomm_sock_connect).
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <errno.h>
#include <unistd.h>
#include <sys/socket.h>
#include <sys/ioctl.h>

#define AF_BLUETOOTH_LOCAL 31
#define BTPROTO_RFCOMM     3

/* Layout REAL del kernel >= 6.10: MAC antes del canal */
struct sockaddr_rc_new {
    uint16_t rc_family;
    uint8_t  rc_bdaddr[6];   /* little-endian */
    uint8_t  rc_channel;
    uint8_t  pad;
};

typedef struct { uint8_t b[6]; } bdaddr_t;

/* struct rfcomm_dev_req del kernel (net/bluetooth/rfcomm.h) */
struct rfcomm_dev_req {
    int16_t  dev_id;
    uint32_t flags;
    bdaddr_t src;            /* dirección local (adaptador) */
    bdaddr_t dst;            /* dirección remota (ELM327) */
    uint8_t  channel;
    uint8_t  pad[3];
};

#define RFCOMMCREATEDEV _IOW('R', 200, int)

int main(int argc, char** argv) {
    if (argc < 2) {
        fprintf(stderr, "uso: %s <MAC> [canal] [dev_id]\n", argv[0]);
        return 2;
    }
    const char* mac = argv[1];
    int chan  = argc > 2 ? atoi(argv[2]) : 1;
    int devid = argc > 3 ? atoi(argv[3]) : 0;

    unsigned int b0, b1, b2, b3, b4, b5;
    if (sscanf(mac, "%02x:%02x:%02x:%02x:%02x:%02x",
               &b0, &b1, &b2, &b3, &b4, &b5) != 6) {
        fprintf(stderr, "MAC invalida: %s\n", mac);
        return 2;
    }

    int sk = -1;
    /* El adaptador puede estar dormido: reintentar unos cuantos veces */
    for (int attempt = 1; attempt <= 8; attempt++) {
        sk = socket(AF_BLUETOOTH_LOCAL, SOCK_STREAM, BTPROTO_RFCOMM);
        if (sk < 0) { perror("socket"); return 1; }

        struct sockaddr_rc_new laddr, raddr;
        memset(&laddr, 0, sizeof laddr);
        laddr.rc_family = AF_BLUETOOTH_LOCAL;      /* BDADDR_ANY, canal 0 */
        if (bind(sk, (struct sockaddr*)&laddr, sizeof laddr) < 0) {
            fprintf(stderr, "bind: %s\n", strerror(errno));
            close(sk);
            sleep(2);
            continue;
        }

        memset(&raddr, 0, sizeof raddr);
        raddr.rc_family = AF_BLUETOOTH_LOCAL;
        raddr.rc_bdaddr[0] = b5; raddr.rc_bdaddr[1] = b4;
        raddr.rc_bdaddr[2] = b3; raddr.rc_bdaddr[3] = b2;
        raddr.rc_bdaddr[4] = b1; raddr.rc_bdaddr[5] = b0;
        raddr.rc_channel = (uint8_t)chan;

        if (connect(sk, (struct sockaddr*)&raddr, sizeof raddr) < 0) {
            fprintf(stderr, "[intento %d] connect: %s\n",
                    attempt, strerror(errno));
            close(sk);
            sleep(3);
            continue;
        }
        printf("conectado a %s canal %d (intento %d)\n", mac, chan, attempt);
        break;
    }
    if (sk < 0) {
        fprintf(stderr, "no se pudo conectar (¿adaptador emparejado y "
                        "despierto? ¿contacto en ON?)\n");
        return 4;
    }

    /* Dirección local real del adaptador vía getsockname */
    struct sockaddr_rc_new laddr;
    socklen_t alen = sizeof laddr;
    memset(&laddr, 0, sizeof laddr);
    getsockname(sk, (struct sockaddr*)&laddr, &alen);

    struct rfcomm_dev_req req;
    memset(&req, 0, sizeof req);
    req.dev_id  = (int16_t)devid;
    req.flags   = (1u << 0) | (1u << 1);   /* REUSE_DLC | RELEASE_ONHUP = 3 */
    memcpy(req.src.b, laddr.rc_bdaddr, 6);                  /* local */
    req.dst.b[0] = b5; req.dst.b[1] = b4; req.dst.b[2] = b3;
    req.dst.b[3] = b2; req.dst.b[4] = b1; req.dst.b[5] = b0;/* remota */
    req.channel = (uint8_t)chan;

    int dev = ioctl(sk, RFCOMMCREATEDEV, &req);
    if (dev < 0) {
        fprintf(stderr, "RFCOMMCREATEDEV: %s\n", strerror(errno));
        close(sk);
        return 5;
    }

    char devname[64];
    snprintf(devname, sizeof devname, "/dev/rfcomm%d", dev);
    printf("READY %s\n", devname);
    fflush(stdout);

    /* El socket queda desconectado por diseño (el DLC pasó al dispositivo):
       no hace falta mantenerlo abierto. */
    close(sk);
    return 0;
}