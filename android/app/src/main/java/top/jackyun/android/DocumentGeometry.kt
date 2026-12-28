package top.jackyun.android

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/** Normalized document coordinates in clockwise TL, TR, BR, BL order. */
internal data class DocPoint(val x: Float, val y: Float)
internal object DocumentGeometry {
    fun fullPage() = listOf(DocPoint(0f, 0f), DocPoint(1f, 0f), DocPoint(1f, 1f), DocPoint(0f, 1f))

    fun area(p: List<DocPoint>): Float {
        if (p.size != 4) return 0f
        var sum = 0f
        for (i in p.indices) {
            val a = p[i]; val b = p[(i + 1) % 4]
            sum += a.x * b.y - a.y * b.x
        }
        return sum / 2f
    }

    fun isValid(p: List<DocPoint>): Boolean {
        if (p.size != 4 || p.any { !it.x.isFinite() || !it.y.isFinite() || it.x !in 0f..1f || it.y !in 0f..1f } || area(p) < 0.025f) return false
        return p.indices.all { i ->
            val a = p[i]; val b = p[(i + 1) % 4]; val c = p[(i + 2) % 4]
            (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > .002f
        }
    }

    fun correctedSize(q: List<DocPoint>, sourceWidth: Int, sourceHeight: Int, limit: Int = 3200): Pair<Int, Int> {
        fun d(a: DocPoint, b: DocPoint) = hypot((a.x - b.x) * sourceWidth, (a.y - b.y) * sourceHeight)
        val w = max(d(q[0], q[1]), d(q[3], q[2])).coerceAtLeast(1f)
        val h = max(d(q[0], q[3]), d(q[1], q[2])).coerceAtLeast(1f)
        val scale = min(1f, limit / max(w, h))
        return Pair((w * scale).toInt().coerceAtLeast(1), (h * scale).toInt().coerceAtLeast(1))
    }

    /**
     * Finds the largest contiguous light region using Otsu segmentation on a low-resolution
     * luminance image. Rejects ambiguous/non-rectangular regions: never silently crop a scan.
     * The suggested quadrilateral must be confirmed or manually adjusted by the user.
     */
    fun detect(luma: IntArray, w: Int, h: Int): List<DocPoint>? {
        if (w < 10 || h < 10 || luma.size != w * h) return null
        val hist = IntArray(256)
        luma.forEach { hist[it.coerceIn(0, 255)]++ }
        val total = luma.size
        val mean = hist.indices.sumOf { it.toDouble() * hist[it] }
        var best = -1.0
        var threshold = 0
        var count = 0
        var sum = 0.0
        for (t in hist.indices) {
            count += hist[t]; sum += t * hist[t]
            if (count == 0 || count == total) continue
            val a = sum / count
            val b = (mean - sum) / (total - count)
            val score = count.toDouble() * (total - count) * (a - b) * (a - b)
            if (score > best) { best = score; threshold = t }
        }
        if (best < 0 || hist.indices.last { hist[it] > 0 } - hist.indices.first { hist[it] > 0 } < 30) return null
        threshold = max(120, threshold + 1)
        val seen = BooleanArray(total)
        val queue = IntArray(total)
        var largest = IntArray(0)
        for (start in luma.indices) {
            if (seen[start] || luma[start] < threshold) continue
            var tail = 1; var head = 0
            queue[0] = start; seen[start] = true
            while (head < tail) {
                val i = queue[head++]
                val x = i % w; val y = i / w
                fun add(j: Int) { if (!seen[j] && luma[j] >= threshold) { seen[j] = true; queue[tail++] = j } }
                if (x > 0) add(i - 1)
                if (x < w - 1) add(i + 1)
                if (y > 0) add(i - w)
                if (y < h - 1) add(i + w)
            }
            if (tail > largest.size) largest = queue.copyOf(tail)
        }
        if (largest.size < total * .12 || largest.size > total * .96) return null
        val coords = largest.map { DocPoint((it % w).toFloat() / (w - 1), (it / w).toFloat() / (h - 1)) }
        val q = listOf(
            coords.minBy { it.x + it.y },
            coords.maxBy { it.x - it.y },
            coords.maxBy { it.x + it.y },
            coords.minBy { it.x - it.y }
        )
        if (!isValid(q) || area(q) < .15f) return null
        val occupancy = largest.size.toFloat() / total / area(q)
        if (occupancy !in .60f..1.20f) return null
        // A page touching two opposite image edges is usually the background.
        val edge = .012f
        if ((q.any { it.x <= edge } && q.any { it.x >= 1f - edge }) ||
            (q.any { it.y <= edge } && q.any { it.y >= 1f - edge })) return null
        return q
    }
}
