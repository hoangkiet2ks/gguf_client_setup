package com.aiphoto.app

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.work.*
import org.json.JSONObject
import java.io.*
import java.net.URL
import javax.net.ssl.HttpsURLConnection

class TransferWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    @Volatile private var connection: HttpsURLConnection? = null

    override fun onStopped() { connection?.disconnect() }

    // Report individual errors as output so a bad file never cancels the rest of the chain.
    private fun failure(message: String) = Result.success(Data.Builder().putString("error", message).build())

    override fun doWork(): Result {
        var staged: File? = null
        var retry = false
        try {
            val spec = TransferSpec.open(inputData)
            if (spec.has("uploadId")) staged = File(applicationContext.cacheDir, "pool-${spec.getString("uploadId")}.part")
            if (System.currentTimeMillis() - spec.getLong("created") > 86400000)
                return failure("Tệp chờ quá 24 giờ. Hãy gửi lại.")
            val http = URL(spec.getString("url")).openConnection() as HttpsURLConnection
            connection = http
            http.instanceFollowRedirects = false
            http.connectTimeout = 15000
            http.readTimeout = 60000
            http.useCaches = false
            http.setRequestProperty("Accept-Encoding", "identity")
            spec.getString("token").takeIf { it.isNotEmpty() }?.let { http.setRequestProperty("Authorization", "Bearer $it") }
            if (staged != null) {
                if (staged.length() != spec.getLong("bytes")) return failure("Thiếu tệp tạm. Hãy chọn lại ảnh.")
                send(http, spec, staged)
            }
            val code = http.responseCode
            if (code == 401 || code == 403) return failure("Kiểm tra mã truy cập máy AI.")
            if (code in listOf(408, 429, 502, 503, 504)) throw IOException()
            if (code !in 200..201) return failure("Máy AI trả về lỗi HTTP $code.")
            if (staged == null) download(http, spec)
            else {
                val reply = JSONObject(http.inputStream.bufferedReader().use { it.readText() })
                require(reply.getInt("count") in 0..1)
            }
            return Result.success(Data.Builder().putBoolean("ok", true).build())
        } catch (_: IOException) {
            if (runAttemptCount < 2 && !isStopped) {
                retry = true
                return Result.retry()
            }
            return failure("Không truyền được tệp. Kiểm tra mạng và dung lượng máy.")
        } catch (_: Exception) {
            return failure("Không thể xử lý tệp nền.")
        } finally {
            connection?.disconnect()
            if (!retry && !isStopped) staged?.delete()
        }
    }

    private fun stream(input: InputStream, output: OutputStream, total: Long): Long {
        val buffer = ByteArray(65536)
        var size = 0L
        var last = -5
        while (!isStopped) {
            val n = input.read(buffer)
            if (n < 0) return size
            output.write(buffer, 0, n)
            size += n
            if (total > 0) {
                val percent = (100 * size / total).toInt().coerceAtMost(100)
                if (percent >= last + 5) {
                    setProgressAsync(Data.Builder().putInt("percent", percent).build())
                    last = percent
                }
            }
        }
        throw InterruptedIOException()
    }

    private fun send(http: HttpsURLConnection, spec: JSONObject, file: File) {
        val upload = spec.getString("uploadId")
        val boundary = "imagegen-$upload"
        val name = spec.getString("name")
        val type = when (name.substringAfterLast('.').lowercase()) {
            "png" -> "image/png"
            "webp" -> "image/webp"
            "bmp" -> "image/bmp"
            else -> "image/jpeg"
        }
        val prefix = ("--$boundary\r\nContent-Disposition: form-data; name=\"uploadId\"\r\n\r\n$upload\r\n" +
            "--$boundary\r\nContent-Disposition: form-data; name=\"name\"\r\n\r\n$name\r\n" +
            "--$boundary\r\nContent-Disposition: form-data; name=\"image\"; filename=\"$name\"\r\nContent-Type: $type\r\n\r\n").toByteArray()
        val suffix = "\r\n--$boundary--\r\n".toByteArray()
        http.requestMethod = "POST"
        http.doOutput = true
        http.setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
        http.setFixedLengthStreamingMode(prefix.size + file.length() + suffix.size)
        http.outputStream.buffered().use { out ->
            out.write(prefix)
            file.inputStream().use { stream(it, out, file.length()) }
            out.write(suffix)
        }
    }

    private fun download(http: HttpsURLConnection, spec: JSONObject) {
        check(Build.VERSION.SDK_INT >= 29)
        val type = http.contentType?.substringBefore(';') ?: ""
        require(type.startsWith("image/"))
        val total = spec.getLong("bytes").takeIf { it > 0 } ?: http.contentLengthLong
        val resolver = applicationContext.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, spec.getString("name"))
            put(MediaStore.MediaColumns.MIME_TYPE, type)
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/AI Photo Editor")
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: error("storage")
        try {
            val size = http.inputStream.use { input ->
                resolver.openOutputStream(uri)!!.use { stream(input, it, total) }
            }
            if (size <= 0 || (total > 0 && size != total)) throw IOException()
            values.clear()
            values.put(MediaStore.MediaColumns.IS_PENDING, 0)
            check(resolver.update(uri, values, null, null) == 1)
        } catch (error: Exception) {
            resolver.delete(uri, null, null)
            throw error
        }
    }
}
