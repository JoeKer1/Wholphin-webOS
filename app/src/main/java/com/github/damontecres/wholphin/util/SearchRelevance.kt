package com.github.damontecres.wholphin.util

import com.github.damontecres.wholphin.data.model.BaseItem
import org.jellyfin.sdk.model.api.BaseItemKind
import java.util.Locale

object SearchRelevance {
    private val REGEX_PATTERN = Regex("^/(.+)/(i)?$")

    fun ranked(
        items: List<BaseItem>,
        query: String,
    ): List<BaseItem> {
        val scorer = Scorer(query)
        return items
            .map { it to scorer.score(it.name, it.type) }
            .sortedBy { it.second }
            .map { it.first }
    }

    fun score(
        item: BaseItem,
        query: String,
    ): Int = score(item.name, item.type, query)

    fun score(
        name: String?,
        type: BaseItemKind,
        query: String,
    ): Int = Scorer(query).score(name, type)

    private class Scorer(
        query: String,
    ) {
        private val locale = Locale.getDefault()
        private val normalizedQuery = query.lowercase(locale)
        private val match = REGEX_PATTERN.matchEntire(query)
        private val regex =
            match?.let {
                val options = if (it.groupValues[2] == "i") setOf(RegexOption.IGNORE_CASE) else emptySet()
                try {
                    Regex(it.groupValues[1], options)
                } catch (_: IllegalArgumentException) {
                    null
                }
            }

        fun score(
            name: String?,
            type: BaseItemKind,
        ): Int {
            if (name == null) return Int.MAX_VALUE
            if (match != null) {
                val score = if (regex?.containsMatchIn(name) == true) 250 else 400
                return score + typeBonus(type)
            }
            val title = name.lowercase(locale)
            return when {
                title == normalizedQuery -> 0
                title.startsWith(normalizedQuery) -> 100
                title.contains(" $normalizedQuery") -> 200
                title.contains(normalizedQuery) -> 300
                else -> fuzzyScore(title, normalizedQuery)
            } + typeBonus(type)
        }
    }

    private fun fuzzyScore(
        name: String,
        query: String,
    ): Int {
        val distance = levenshteinDistance(name, query)
        val maxLen = maxOf(name.length, query.length)
        val similarity = 1.0 - (distance.toDouble() / maxLen)

        return when {
            similarity >= 0.8 -> 350
            similarity >= 0.6 -> 375
            else -> 400
        }
    }

    private fun levenshteinDistance(
        s1: String,
        s2: String,
    ): Int {
        // Each cell only needs the previous row and the current left neighbor.
        if (s2.length > s1.length) return levenshteinDistance(s2, s1)
        val row = IntArray(s2.length + 1) { it }
        for (i in s1.indices) {
            var diagonal = row[0]
            row[0] = i + 1
            for (j in s2.indices) {
                val above = row[j + 1]
                row[j + 1] =
                    if (s1[i] == s2[j]) diagonal else 1 + minOf(above, row[j], diagonal)
                diagonal = above
            }
        }
        return row.last()
    }

    private fun typeBonus(type: BaseItemKind): Int =
        when (type) {
            BaseItemKind.SERIES -> 0
            BaseItemKind.MOVIE -> 1
            BaseItemKind.BOX_SET -> 2
            BaseItemKind.EPISODE -> 10
            else -> 5
        }
}
