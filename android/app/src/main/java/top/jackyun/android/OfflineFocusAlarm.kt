package top.jackyun.android

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/** Inexact system alarm, independent of the suspended WebView. No exact-alarm privilege required. */
object OfflineFocusAlarm {
    private const val CHANNEL = "jackyun_offline_focus"
    private const val NOTIFICATION = 45821
    private const val REQUEST = 45821
    private const val PREFS = "jackyun_offline_focus"
    private val lock = Any()

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun alarm(context: Context) = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    private fun intent(context: Context, deadline: Long) = PendingIntent.getBroadcast(
        context, REQUEST, Intent(context, OfflineFocusReceiver::class.java).putExtra("deadline", deadline),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    fun schedule(context: Context, deadline: Long): Boolean = synchronized(lock) {
        val now = System.currentTimeMillis()
        if (deadline <= 0 || deadline > now + 24 * 60 * 60 * 1000L) return@synchronized false
        val preferences = prefs(context)
        // An already completed timer must not notify again when the WebView resumes.
        if (preferences.getLong("completed", 0) == deadline) return@synchronized true
        if (!preferences.edit().putLong("deadline", deadline).commit()) return@synchronized false
        if (deadline <= now) {
            complete(context, deadline)
            return@synchronized true
        }
        try {
            alarm(context).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, deadline, intent(context, deadline))
            true
        } catch (_: Exception) { false }
    }

    fun cancel(context: Context) = synchronized(lock) {
        prefs(context).edit().putLong("deadline", 0).commit()
        alarm(context).cancel(intent(context, 0))
    }

    fun complete(context: Context, deadline: Long): Boolean = synchronized(lock) {
        val preferences = prefs(context)
        if (deadline <= 0 || System.currentTimeMillis() < deadline ||
            preferences.getLong("deadline", 0) != deadline ||
            preferences.getLong("completed", 0) == deadline) return@synchronized false
        if (!preferences.edit().putLong("completed", deadline).putLong("deadline", 0).commit()) return@synchronized false
        alarm(context).cancel(intent(context, 0))
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            return@synchronized true
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(NotificationChannel(CHANNEL, "离线专注提醒", NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(context, REQUEST,
            Intent(Intent.ACTION_VIEW, Uri.parse("jackyun://open/focus"), context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        try {
            manager.notify(NOTIFICATION, NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("JackYun 专注完成").setContentText("本轮专注已结束")
                .setContentIntent(open).setAutoCancel(true).build())
        } catch (_: Exception) { /* Timer still completed; app shows the state. */ }
        true
    }
}

class OfflineFocusReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        OfflineFocusAlarm.complete(context, intent.getLongExtra("deadline", 0))
    }
}
