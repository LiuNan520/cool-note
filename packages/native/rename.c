/* Darwin's renamex_np is exported by libSystem. These declarations also permit
 * a cross-build without redistributing SDK headers. No shell or environment input. */
#if defined(__APPLE__) && __has_include(<stdio.h>) && __has_include(<errno.h>)
#include <stdio.h>
#include <errno.h>
#else
extern int renamex_np(const char *from, const char *to, unsigned int flags);
extern int *__error(void);
#define errno (*__error())
#endif
#ifndef RENAME_SWAP
#define RENAME_SWAP 0x00000002
#endif
#ifndef RENAME_EXCL
#define RENAME_EXCL 0x00000004
#endif

int main(int argc, char **argv) {
    if (argc != 4 || !argv[1][0] || argv[1][1] || argv[2][0] != '/' || argv[3][0] != '/') return 22;
    unsigned int flags;
    if (argv[1][0] == 'x') flags = RENAME_SWAP;
    else if (argv[1][0] == 'n') flags = RENAME_EXCL;
    else return 22;
    if (renamex_np(argv[2], argv[3], flags) == 0) return 0;
    int code = errno;
    return code > 0 && code < 126 ? code : 5;
}
