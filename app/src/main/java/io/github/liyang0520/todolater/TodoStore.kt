package io.github.liyang0520.todolater

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject
import java.util.GregorianCalendar
import java.util.Locale
import java.util.TimeZone

/** All browser bridge and document worker operations share this serialization boundary. */
internal class TodoStore(context: Context) : SQLiteOpenHelper(context, "todo.db", null, 1) {
    private companion object {
        const val FORMAT = "todo-later"
        const val VERSION = 1
        const val MAX_TIME = 253_402_300_799_999L
        val ID = Regex("[a-f0-9]{32}")
        val DAY = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
        val CLOCK = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """CREATE TABLE tasks (
                id TEXT PRIMARY KEY NOT NULL,
                updated INTEGER NOT NULL,
                deleted INTEGER NOT NULL,
                payload TEXT NOT NULL
            )"""
        )
        db.execSQL("CREATE TABLE draft (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        error("Missing migration from $oldVersion to $newVersion")
    }

    private fun tasks(): JSONArray {
        val result = JSONArray()
        readableDatabase.rawQuery("SELECT payload FROM tasks ORDER BY updated DESC, id", null).use { c ->
            while (c.moveToNext()) result.put(JSONObject(c.getString(0)))
        }
        return result
    }

    private fun draft(): JSONObject? =
        readableDatabase.rawQuery("SELECT payload FROM draft WHERE id=1", null).use { c ->
            if (c.moveToFirst()) JSONObject(c.getString(0)) else null
        }

    private fun clearDraft() {
        writableDatabase.delete("draft", "id=1", null)
    }

    private inline fun <T> transaction(action: () -> T): T {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val result = action()
            db.setTransactionSuccessful()
            return result
        } finally {
            db.endTransaction()
        }
    }

    private fun store(task: JSONObject, merge: Boolean = false): Boolean {
        val values = ContentValues().apply {
            put("id", task.getString("id"))
            put("updated", task.getLong("updated"))
            put("deleted", task.getLong("deleted"))
            put("payload", task.toString())
        }
        val policy = if (merge) SQLiteDatabase.CONFLICT_IGNORE else SQLiteDatabase.CONFLICT_REPLACE
        return writableDatabase.insertWithOnConflict("tasks", null, values, policy) != -1L
    }

    @Synchronized
    fun execute(op: String, input: JSONObject): Any {
        when (op) {
            "load" -> return JSONObject().put("tasks", tasks()).put("draft", draft() ?: JSONObject.NULL)
            "draft" -> writableDatabase.execSQL(
                "INSERT OR REPLACE INTO draft (id, payload) VALUES (1, ?)",
                arrayOf(fields(input, isDraft = true).toString())
            )
            "discard" -> clearDraft()
            "save" -> transaction {
                check(store(validated(input)))
                clearDraft()
            }
            "put" -> check(store(validated(input)))
            "purge" -> transaction<Unit> {
                val id = input.getString("id")
                require(ID.matches(id))
                val removed = writableDatabase.delete("tasks", "id=? AND deleted>0", arrayOf(id))
                if (removed == 1 && draft()?.getString("id") == id) clearDraft()
            }
            else -> throw IllegalArgumentException()
        }
        return JSONObject.NULL
    }

    @Synchronized
    fun backup(): ByteArray = JSONObject()
        .put("format", FORMAT)
        .put("version", VERSION)
        .put("exportedAt", System.currentTimeMillis())
        .put("tasks", tasks())
        .toString().toByteArray(Charsets.UTF_8)

    /** Roll back the whole import on malformed content. Local IDs, even in trash, take precedence. */
    @Synchronized
    fun merge(file: JSONObject): Int {
        require(file.get("format") == FORMAT && file.get("version") == VERSION)
        val items = file.getJSONArray("tasks")
        val editing = draft()?.getString("id")
        return transaction {
            var count = 0
            for (i in 0 until items.length()) {
                val task = validated(items.getJSONObject(i))
                if (task.getString("id") != editing && store(task, merge = true)) count++
            }
            count
        }
    }

    private fun fields(input: JSONObject, isDraft: Boolean): JSONObject {
        val id = input.get("id")
        val title = input.get("title")
        val note = input.get("note")
        val star = input.get("star")
        require(id is String && ((isDraft && id.isEmpty()) || ID.matches(id)))
        require(title is String && title.length <= 240 && (isDraft || title.isNotBlank()))
        require(note is String && note.length <= 10_000)
        require(star is Boolean)
        return JSONObject().put("id", id).put("title", title).put("note", note).put("star", star)
    }

    private fun timestamp(input: JSONObject, key: String): Long {
        val value = input.get(key)
        require(value is Int || value is Long)
        return (value as Number).toLong().also { require(it in 0..MAX_TIME) }
    }

    // Keep the completion date exactly as observed on the phone. UTC here is only for checking
    // the shape of the calendar date, never for deriving the day from the completion timestamp.
    private fun checkDay(day: String) {
        require(DAY.matches(day) && day >= "1970-01-01")
        val calendar = GregorianCalendar(TimeZone.getTimeZone("UTC"), Locale.ROOT)
        calendar.isLenient = false
        calendar.clear()
        calendar.set(day.substring(0, 4).toInt(), day.substring(5, 7).toInt() - 1, day.substring(8).toInt())
        calendar.timeInMillis // Triggers strict validation of e.g. February 29.
    }

    private fun validated(input: JSONObject): JSONObject {
        val task = fields(input, isDraft = false)
        val done = timestamp(input, "done")
        val day = input.get("day")
        require(day is String)
        val clock = input.get("clock")
        require(clock is String)
        if (done == 0L) {
            require(day.isEmpty() && clock.isEmpty())
        } else {
            checkDay(day)
            require(CLOCK.matches(clock))
        }
        return task.put("created", timestamp(input, "created"))
            .put("updated", timestamp(input, "updated"))
            .put("done", done)
            .put("day", day)
            .put("clock", clock)
            .put("deleted", timestamp(input, "deleted"))
    }
}
