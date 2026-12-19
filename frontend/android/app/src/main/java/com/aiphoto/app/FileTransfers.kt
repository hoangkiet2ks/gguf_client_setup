package com.aiphoto.app

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.lifecycle.Observer
import androidx.work.*
import com.getcapacitor.*
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.io.File
import java.net.URI
import java.security.KeyStore
import java.util.UUID
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// WorkManager stores its input in SQLite. Seal the short-lived request, including
// the signed URL, with a per-installation key before passing it to WorkManager.
internal object TransferSpec {
    const val QUEUE = "image-transfers-v1"
    private const val alias = "imagegen-transfer-v1"
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance("AES", "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generateKey()
        }
    }

    fun seal(spec: JSONObject): Data {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        return Data.Builder().putByteArray("iv", cipher.iv)
            .putByteArray("request", cipher.doFinal(spec.toString().toByteArray())).build()
    }

    fun open(data: Data): JSONObject {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data.getByteArray("iv")!!))
        return JSONObject(String(cipher.doFinal(data.getByteArray("request")!!), Charsets.UTF_8))
    }
}

@CapacitorPlugin(name = "FileTransfers")
class FileTransfers : Plugin() {
    private val io = Executors.newSingleThreadExecutor()
    private val observers = mutableMapOf<UUID, Observer<WorkInfo?>>()
    private val manager by lazy { WorkManager.getInstance(context.applicationContext) }

    @PluginMethod
    fun capabilities(call: PluginCall) {
        call.resolve(JSObject().put("downloads", Build.VERSION.SDK_INT >= 29))
    }

    @PluginMethod
    fun enqueue(call: PluginCall) {
        io.execute {
            try {
                val url = URI(call.getString("url")!!)
                val name = call.getString("name")!!
                val upload = call.getBoolean("upload", false) == true
                require(url.scheme == "https" && url.host != null && url.userInfo == null && url.fragment == null)
                require(name.length in 1..240 && name.none { it < ' ' || it == '/' || it == '\\' || it == '"' } && name !in listOf(".", ".."))
                val spec = JSONObject().put("url", url.toASCIIString()).put("name", name)
                    .put("bytes", call.data.optLong("bytes", 0L)).put("created", System.currentTimeMillis())
                if (upload) {
                    require(url.path == "/api/batch/items" && url.query == null)
                    val id = UUID.fromString(call.getString("uploadId")).toString()
                    val file = File(context.cacheDir, "pool-$id.part")
                    require(file.length() in 1L..52428800L && file.length() == spec.getLong("bytes"))
                    spec.put("uploadId", id).put("token", call.getString("token") ?: "")
                } else {
                    require(Build.VERSION.SDK_INT >= 29)
                    require(Regex("/api/(gallery|chats/[a-zA-Z0-9-]+/media)/[^/]+").matches(url.path))
                    spec.put("token", call.getString("token") ?: "")
                }
                val work = OneTimeWorkRequest.Builder(TransferWorker::class.java)
                    .setInputData(TransferSpec.seal(spec))
                    .addTag(if (upload) "upload" else "download")
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .build()
                manager.enqueueUniqueWork(TransferSpec.QUEUE, ExistingWorkPolicy.APPEND_OR_REPLACE, work).result.get()
                call.resolve(JSObject().put("id", work.id.toString()))
            } catch (_: Exception) {
                call.reject("Không xếp được tệp vào hàng đợi nền.")
            }
        }
    }

    override fun handleOnDestroy() {
        io.shutdown()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun pending(call: PluginCall) {
        io.execute {
            try {
                val jobs = JSArray()
                manager.getWorkInfosForUniqueWork(TransferSpec.QUEUE).get().filterNot { it.state.isFinished }.forEach {
                    jobs.put(JSObject().put("id", it.id.toString()).put("upload", it.tags.contains("upload")))
                }
                call.resolve(JSObject().put("jobs", jobs))
            } catch (_: Exception) { call.reject("Không đọc được hàng đợi.") }
        }
    }

    @PluginMethod
    fun watch(call: PluginCall) {
        val id = UUID.fromString(call.getString("id"))
        activity.runOnUiThread {
            val live = manager.getWorkInfoByIdLiveData(id)
            val observer = Observer<WorkInfo?> { info ->
                if (info == null) return@Observer
                if (info.state.isFinished) {
                    observers.remove(id)?.let { live.removeObserver(it) }
                    if (info.outputData.getBoolean("ok", false)) call.resolve()
                    else call.reject(info.outputData.getString("error") ?: "Truyền tệp bị gián đoạn.")
                } else {
                    notifyListeners("progress", JSObject().put("id", id.toString())
                        .put("percent", info.progress.getInt("percent", -1)))
                }
            }
            observers[id] = observer
            live.observe(activity, observer)
        }
    }
}
