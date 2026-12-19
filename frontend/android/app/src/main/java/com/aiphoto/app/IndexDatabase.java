package com.aiphoto.app;

import androidx.annotation.NonNull;
import androidx.room.*;

@Database(entities = IndexDatabase.Entry.class, version = 1, exportSchema = false)
public abstract class IndexDatabase extends RoomDatabase {
    @Entity(tableName = "snapshots")
    public static class Entry {
        @PrimaryKey @NonNull public String name = "";
        @NonNull public String scope = "";
        @NonNull public String payload = "";
        public long saved;
    }

    @Dao
    public interface Records {
        @Query("DELETE FROM snapshots WHERE saved < :cutoff OR saved > :now OR scope != :scope")
        void prune(long cutoff, long now, String scope);

        @Query("SELECT payload FROM snapshots WHERE name = :name AND scope = :scope")
        String read(String name, String scope);

        @Insert(onConflict = OnConflictStrategy.REPLACE)
        void write(Entry entry);

        @Query("DELETE FROM snapshots")
        void clear();
    }

    public abstract Records records();
}
