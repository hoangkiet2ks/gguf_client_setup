package com.aiphoto.app

import androidx.room.Room
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.Executors

@CapacitorPlugin(name = "DeviceIndex")
class DeviceIndex : Plugin() {
    companion object {
        private val io = Executors.newSingleThreadExecutor()
        private const val MAX_AGE = 24L * 60 * 60 * 1000
    }

    private val database = lazy {
        Room.databaseBuilder(context.applicationContext, IndexDatabase::class.java, "image-index.db")
            .build()
    }

    private fun run(call: PluginCall, action: (IndexDatabase.Records) -> JSObject) {
        io.execute {
            try {
                call.resolve(action(database.value.records()))
            } catch (_: Exception) {
                call.reject("Không truy cập được bộ nhớ đệm.")
            }
        }
    }

    @PluginMethod
    fun clear(call: PluginCall) = run(call) { records ->
        records.clear()
        JSObject()
    }

    @PluginMethod
    fun access(call: PluginCall) = run(call) { records ->
        val key = call.getString("name") ?: error("name")
        val partition = call.getString("scope") ?: error("scope")
        require(key == "gallery" || key == "chats")
        require(partition.matches(Regex("[a-f0-9]{64}")))
        val now = System.currentTimeMillis()
        records.prune(now - MAX_AGE, now, partition)
        val value = call.getString("payload")
        val result = JSObject()
        if (value == null) {
            result.put("payload", records.read(key, partition))
        } else {
            require(value.toByteArray().size <= 1024 * 1024)
            records.write(IndexDatabase.Entry().apply {
                name = key
                scope = partition
                saved = now
                payload = value
            })
        }
        result
    }

    override fun handleOnDestroy() {
        io.execute { if (database.isInitialized()) database.value.close() }
        super.handleOnDestroy()
    }
}
