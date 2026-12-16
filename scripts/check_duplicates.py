"""Greedy disjoint pairs, ordered by token count then stable path and offset."""
from collections import defaultdict
from heapq import heapify, heappop, heappush

MIN_LINES = 8
MIN_TOKENS = 80


def pairs(files):
    # Keep identifiers, punctuation and logical line boundaries. Intern repeated lines.
    ids = {}
    sequences = {}
    positions = defaultdict(list)
    candidates = []
    for file, (language, lines) in sorted(files.items()):
        seq = [ids.setdefault(tuple(tokens), len(ids)) for _, tokens in lines]
        sequences[file] = seq
        for j in range(len(seq) - MIN_LINES + 1):
            key = language, tuple(seq[j:j + MIN_LINES])
            for other, i in positions[key]:
                if file == other and j - i < MIN_LINES:
                    continue
                prev = sequences[other]
                if i and j and seq[j - 1] == prev[i - 1]:
                    continue  # already considered as part of a longer match
                size = MIN_LINES
                while (j + size < len(seq) and i + size < len(prev)
                       and (file != other or i + size < j)
                       and seq[j + size] == prev[i + size]):
                    size += 1
                count = sum(len(tokens) for _, tokens in lines[j:j + size])
                if count >= MIN_TOKENS:
                    candidates.append((-count, other, i, file, j, size))
            positions[key].append((file, j))

    taken = defaultdict(set)
    heapify(candidates)
    while candidates:
        _, a, i, b, j, size = heappop(candidates)
        if not taken[a].isdisjoint(range(i, i + size)) or not taken[b].isdisjoint(range(j, j + size)):
            # A shared closing brace may extend a new copy into a longer old pair.
            # Requeue only the still-disjoint runs that meet both original thresholds.
            start = 0
            for end in range(size + 1):
                if end < size and i + end not in taken[a] and j + end not in taken[b]:
                    continue
                if end - start >= MIN_LINES:
                    count = sum(len(t) for _, t in files[a][1][i + start:i + end])
                    if count >= MIN_TOKENS:
                        heappush(candidates, (-count, a, i + start, b, j + start, end - start))
                start = end + 1
            continue
        taken[a].update(range(i, i + size))
        taken[b].update(range(j, j + size))
        yield tuple((path, files[path][1][start][0], files[path][1][start + size - 1][0])
                    for path, start in ((a, i), (b, j)))
