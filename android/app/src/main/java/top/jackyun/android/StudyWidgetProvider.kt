package top.jackyun.android

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews

/** Explicit immutable PendingIntents; works offline and carries no personal data on the launcher. */
class StudyWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        fun portal(path: String, code: Int): PendingIntent = PendingIntent.getActivity(context, code,
            Intent(Intent.ACTION_VIEW, Uri.parse("jackyun://open/$path"), context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP), flags)
        val scan = PendingIntent.getActivity(context, 1303,
            Intent(context, DocumentStudioActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags)
        ids.forEach { id ->
            val views = RemoteViews(context.packageName, R.layout.widget_study)
            views.setOnClickPendingIntent(R.id.widget_cue, portal("cue", 1301))
            views.setOnClickPendingIntent(R.id.widget_tasks, portal("tasks", 1302))
            views.setOnClickPendingIntent(R.id.widget_scan, scan)
            manager.updateAppWidget(id, views)
        }
    }
}
