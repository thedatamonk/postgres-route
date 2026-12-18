/*
 * pg-mincore: report which 8 KB Postgres pages of a file are in the
 * Linux page cache, using mincore().
 *
 * Usage: pg-mincore FILE [FILE...]
 * Prints one JSON object per file:
 *   {"file":"...","blocks":N,"resident":M,"partial":P,"map":"0120..."}
 * map has one character per 8 KB block:
 *   0 = no OS page of the block is cached
 *   1 = all OS pages of the block are cached
 *   2 = some are cached (partial)
 *
 * mmap() + mincore() only ask the kernel; they do not read the file,
 * so running this does not change what is cached.
 */
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#define PG_BLOCK 8192

static int report(const char *path)
{
    int fd = open(path, O_RDONLY);
    if (fd < 0) {
        fprintf(stderr, "%s: %s\n", path, strerror(errno));
        return 1;
    }
    struct stat st;
    if (fstat(fd, &st) < 0) { close(fd); return 1; }

    long os_page = sysconf(_SC_PAGESIZE);
    size_t size = (size_t) st.st_size;
    size_t blocks = size / PG_BLOCK;

    if (size == 0) {
        printf("{\"file\":\"%s\",\"blocks\":0,\"resident\":0,\"partial\":0,\"os_page\":%ld,\"map\":\"\"}\n", path, os_page);
        close(fd);
        return 0;
    }

    void *addr = mmap(NULL, size, PROT_READ, MAP_SHARED, fd, 0);
    if (addr == MAP_FAILED) {
        fprintf(stderr, "%s: mmap: %s\n", path, strerror(errno));
        close(fd);
        return 1;
    }

    size_t os_pages = (size + os_page - 1) / os_page;
    unsigned char *vec = malloc(os_pages);
    char *map = malloc(blocks + 1);
    if (!vec || !map || mincore(addr, size, vec) < 0) {
        fprintf(stderr, "%s: mincore: %s\n", path, strerror(errno));
        munmap(addr, size); close(fd); free(vec); free(map);
        return 1;
    }

    size_t resident = 0, partial = 0;
    for (size_t b = 0; b < blocks; b++) {
        size_t first = (b * PG_BLOCK) / os_page;
        size_t last = ((b + 1) * PG_BLOCK - 1) / os_page;
        size_t in = 0, total = last - first + 1;
        for (size_t p = first; p <= last; p++)
            if (vec[p] & 1) in++;
        if (in == total) { map[b] = '1'; resident++; }
        else if (in > 0) { map[b] = '2'; partial++; }
        else map[b] = '0';
    }
    map[blocks] = '\0';

    printf("{\"file\":\"%s\",\"blocks\":%zu,\"resident\":%zu,\"partial\":%zu,\"os_page\":%ld,\"map\":\"%s\"}\n",
           path, blocks, resident, partial, os_page, map);

    munmap(addr, size); close(fd); free(vec); free(map);
    return 0;
}

int main(int argc, char **argv)
{
    if (argc < 2) {
        fprintf(stderr, "usage: %s FILE [FILE...]\n", argv[0]);
        return 2;
    }
    int rc = 0;
    for (int i = 1; i < argc; i++)
        rc |= report(argv[i]);
    return rc;
}
