package top.jackyun.android

import kotlin.math.abs

/** Standalone JVM regression fixture: compile with DocumentGeometry.kt and invoke this main. */
fun main() {
    val w = 100; val h = 100
    val target = listOf(DocPoint(.19f, .19f), DocPoint(.79f, .10f), DocPoint(.84f, .84f), DocPoint(.10f, .69f))
    fun inside(x: Float, y: Float): Boolean = target.indices.all { i ->
        val a = target[i]; val b = target[(i + 1) % 4]
        (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0f
    }
    val scene = IntArray(w * h) { i ->
        val x = i % w; val y = i / w
        if (!inside(x.toFloat() / (w - 1), y.toFloat() / (h - 1))) 40
        // Deliberate dark text in the page interior: connected paper should remain dominant.
        else if (x in 32..70 && y in 30..65 && y % 7 == 0) 25
        else 240
    }
    val detected = DocumentGeometry.detect(scene, w, h) ?: error("Trapezoid not detected")
    check(DocumentGeometry.isValid(detected))
    detected.zip(target).forEach { (a, b) -> check(abs(a.x - b.x) < .035f && abs(a.y - b.y) < .035f) { "Bad corner $a expected $b" } }
    check(DocumentGeometry.detect(IntArray(w * h) { 245 }, w, h) == null) { "Uniform page should require manual crop" }
    val crossing = listOf(DocPoint(0f, 0f), DocPoint(1f, 1f), DocPoint(1f, 0f), DocPoint(0f, 1f))
    check(!DocumentGeometry.isValid(crossing)) { "Crossed-corners should not warp" }
    check(!DocumentGeometry.isValid(listOf(DocPoint(0f, 0f), DocPoint(1f, 0f), DocPoint(1f, .005f), DocPoint(0f, .005f))))
    val output = DocumentGeometry.correctedSize(DocumentGeometry.fullPage(), 4000, 3000)
    check(output == (3200 to 2400)) { "Output cap/aspect changed: $output" }
    println("5 document geometry regression checks passed")
}
