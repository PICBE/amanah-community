# Desain Skema & ERD Sprint 1 (Amanah Community)

Dokumen ini mendefinisikan entitas database inti fondasi Sprint 1 dan peta relasinya untuk Cloudflare D1.

## 1. Diagram Relasi Entitas (ERD) Sprint 1

```
+--------------------+        +-------------------------+
|       users        |        |      user_sessions      |
+--------------------+        +-------------------------+
| PK id              |<-------| FK user_id              |
|    email (opt, U)  |        | PK id                   |
|    phone (opt, U)  |        |    token_hash (U)       |
|    password_hash   |        |    device_name          |
|    full_name       |        |    expires_at           |
|    is_active       |        |    revoked_at           |
+---------+----------+        +-------------------------+
          |
          | (created_by)
          v
+--------------------+        +-------------------------+
|   organizations    |------->|   organization_units    |
+--------------------+ 1    N +-------------------------+
| PK id              |        | PK id                   |
|    code (U)        |        | FK organization_id      |
|    name            |        | FK parent_unit_id (opt) |
|    legal_type      |        |    code (U per org)     |
|    created_by      |        |    name                 |
+--------------------+        |    institution_type     |
                              +------------+------------+
                                           |
                                           | 1
                                           |
                                           | N
                              +------------v------------+
+--------------------+        |       memberships       |
|       roles        |<-------+-------------------------+
+--------------------+ 1    N | PK id                   |
| PK id              |        | FK user_id              |
|    code (U)        |        | FK unit_id              |
|    name            |        | FK role_id              |
|    scope           |        |    status (ACTIVE, ...) |
+---------+----------+        +-------------------------+
          |
          | 1
          v N
+--------------------+
|  role_permissions  |
+--------------------+
| PK(role, perm)     |
+---------+----------+
          ^ N
          | 1
+---------+----------+
|    permissions     |
+--------------------+
| PK id              |
|    code (U)        |
|    module          |
+--------------------+
```

## 2. Aturan Multi-Lembaga & RBAC

1. **Multi-Unit**: Pengguna dapat memiliki membership di Unit A sebagai `BENDAHARA`, dan di Unit B sebagai `ANGGOTA` atau `GURU_USTAZ`.
2. **Isolasi Data**: Setiap query operasional wajib mencantumkan `unit_id`.
3. **Pencabutan Akses**: Sesi login dapat dicabut sewaktu-waktu oleh pengguna tanpa mengganggu akun.
4. **Jejak Audit**: Setiap aksi pembuatan unit, penambahan anggota, dan penggantian role dicatat di tabel `audit_logs`.
