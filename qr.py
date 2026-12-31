"""A QR code from a short text, as SVG. Byte mode, error correction M, versions 1 to 6 (up to 106 characters)."""
SPEC = {1: (10, [16]), 2: (16, [28]), 3: (26, [44]), 4: (18, [32, 32]), 5: (24, [43, 43]), 6: (16, [27] * 4)}
EXP, LOG = [1] * 512, [0] * 256
for i in range(1, 512):
    EXP[i] = EXP[i - 1] << 1 ^ (0x11D if EXP[i - 1] & 128 else 0)
for i in range(255):
    LOG[EXP[i]] = i


def ecc(data, n):
    gen = [1]
    for i in range(n):
        gen = [a ^ b for a, b in zip(gen + [0], [0] + [EXP[LOG[g] + i] for g in gen])]
    rem = list(data) + [0] * n
    for i in range(len(data)):
        k = rem[i]
        if k:
            for j, g in enumerate(gen):
                rem[i + j] ^= EXP[LOG[g] + LOG[k]]
    return rem[-n:]


def matrix(text):
    raw = text.encode()
    v = next((v for v, (_, b) in SPEC.items() if len(raw) + 2 <= sum(b)), None)
    if not v:
        raise ValueError("too long for this QR code")
    n, blocks = SPEC[v]
    bits = f"0100{len(raw):08b}" + "".join(f"{b:08b}" for b in raw) + "0000"
    bits += "0" * (-len(bits) % 8)
    data = [int(bits[i:i + 8], 2) for i in range(0, len(bits), 8)]
    data += [0xEC, 0x11] * 60
    parts, at = [], 0
    for b in blocks:
        parts.append(data[at:at + b])
        at += b
    codes = [ecc(p, n) for p in parts]
    stream = [p[i] for i in range(max(blocks)) for p in parts if i < len(p)] + [c[i] for i in range(n) for c in codes]
    bits = "".join(f"{b:08b}" for b in stream) + "0" * (7 if v > 1 else 0)
    size = 17 + 4 * v
    m, fixed = [[0] * size for _ in range(size)], [[False] * size for _ in range(size)]

    def put(r, c, x):
        if 0 <= r < size and 0 <= c < size:
            m[r][c], fixed[r][c] = int(x), True

    for r0, c0 in ((0, 0), (0, size - 7), (size - 7, 0)):
        for r in range(-1, 8):
            for c in range(-1, 8):
                put(r0 + r, c0 + c, 0 <= r < 7 and 0 <= c < 7 and max(abs(r - 3), abs(c - 3)) != 2)
    for i in range(8, size - 8):
        put(6, i, i % 2 == 0)
        put(i, 6, i % 2 == 0)
    if v > 1:
        for r in range(-2, 3):
            for c in range(-2, 3):
                put(size - 7 + r, size - 7 + c, max(abs(r), abs(c)) != 1)
    for i in range(9):                               # room for the format, filled in below
        put(8, i, m[8][i]) if i != 6 else None
        put(i, 8, m[i][8]) if i != 6 else None
    for i in range(8):
        put(8, size - 1 - i, 0)
        put(size - 1 - i, 8, 0)
    put(size - 8, 8, 1)
    k, up = 0, True
    for c in range(size - 1, 0, -2):
        c -= c <= 6
        for r in (range(size - 1, -1, -1) if up else range(size)):
            for x in (c, c - 1):
                if not fixed[r][x]:
                    m[r][x] = int(bits[k]) ^ ((r + x) % 2 == 0)      # mask 0
                    k += 1
        up = not up
    f = 0 << 3 | 0                                    # level M, mask 0
    d = f << 10
    for i in range(14, 9, -1):
        if d >> i & 1:
            d ^= 0x537 << (i - 10)
    f = (f << 10 | d) ^ 0x5412
    for i in range(15):
        b = f >> i & 1
        r, c = (i, 8) if i < 6 else (i + 1, 8) if i < 8 else (size - 15 + i, 8)
        m[r][c] = b
        r, c = (8, size - 1 - i) if i < 8 else (8, 7) if i == 8 else (8, 14 - i)
        m[r][c] = b
    return m


def path(text):
    """(size with the quiet border, SVG path of the dark squares)"""
    m = matrix(text)
    return len(m) + 8, "".join(f"M{c + 4} {r + 4}h1v1h-1z" for r, row in enumerate(m) for c, x in enumerate(row) if x)
