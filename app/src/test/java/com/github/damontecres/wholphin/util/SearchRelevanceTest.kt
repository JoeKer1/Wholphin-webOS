package com.github.damontecres.wholphin.util

import org.jellyfin.sdk.model.api.BaseItemKind
import org.junit.Assert.assertEquals
import org.junit.Test

class SearchRelevanceTest {
    private fun score(
        title: String?,
        query: String,
    ) = SearchRelevance.score(title, BaseItemKind.SERIES, query)

    @Test
    fun regexUsesOriginalTitleAndHonorsCaseFlag() {
        assertEquals(250, score("Ember", "/^Em/"))
        assertEquals(400, score("Ember", "/^em/"))
        assertEquals(250, score("Ember", "/^em/i"))
        assertEquals(400, score("Ember", "/[/"))
    }

    @Test
    fun plainQueriesPreserveRankingAndFuzzyThresholds() {
        assertEquals(Int.MAX_VALUE, score(null, "ember"))
        assertEquals(0, score("Ember", "EMBER"))
        assertEquals(100, score("Ember TV", "ember"))
        assertEquals(200, score("The Ember", "ember"))
        assertEquals(300, score("Remember", "ember"))
        assertEquals(350, score("Ember", "emter"))
        assertEquals(350, score("Ember", "emer"))
        assertEquals(350, score("Emer", "ember"))
        assertEquals(375, score("Ember", "ambes"))
        assertEquals(400, score("Ember", "stone"))
    }
}
