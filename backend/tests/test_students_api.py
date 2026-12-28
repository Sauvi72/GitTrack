import pytest
from app.services.github_client import GitHubClient, GitHubUserNotFoundError


def test_create_and_get_students(client, monkeypatch):
    monkeypatch.setattr("app.api.students.run_background_student_sync", lambda job_id: None)
    # Mock GitHubClient.get_user
    def mock_get_user(self, username):
        if username == "octocat_student":
            return {
                "login": "octocat_student",
                "id": 112233,
                "html_url": "https://github.com/octocat_student",
                "name": "Octo Cat Jr."
            }
        raise GitHubUserNotFoundError(f"User {username} not found")

    monkeypatch.setattr(GitHubClient, "get_user", mock_get_user)

    # 1. Create student
    res = client.post("/api/students", json={
        "github_username": "octocat_student",
        "display_name": "Octo Custom"
    })
    assert res.status_code == 201
    created = res.json()
    assert created["github_username"] == "octocat_student"
    assert created["github_user_id"] == 112233
    assert created["display_name"] == "Octo Custom"
    assert created["is_active"] is True
    student_id = created["id"]

    # 2. Reject duplicate username
    res_dup = client.post("/api/students", json={"github_username": "OCTOCAT_STUDENT"})
    assert res_dup.status_code == 400

    # 3. Reject non-existent GitHub user
    res_404 = client.post("/api/students", json={"github_username": "ghost_nonexistent"})
    assert res_404.status_code == 404

    # 4. Get list of students (paginated)
    res_list = client.get("/api/students")
    assert res_list.status_code == 200
    data = res_list.json()
    assert "items" in data
    assert data["page"] == 1
    assert data["limit"] == 50
    assert data["total"] >= 1
    assert any(s["id"] == student_id for s in data["items"])

    # 5. Search students
    res_search = client.get("/api/students?q=octo")
    assert res_search.status_code == 200
    assert len(res_search.json()["items"]) >= 1

    # 6. Get single student
    res_single = client.get(f"/api/students/{student_id}")
    assert res_single.status_code == 200
    assert res_single.json()["id"] == student_id

    # 7. Update student
    res_update = client.patch(f"/api/students/{student_id}", json={
        "display_name": "Updated Name"
    })
    assert res_update.status_code == 200
    assert res_update.json()["display_name"] == "Updated Name"

    # 8. Delete student permanently
    res_delete = client.delete(f"/api/students/{student_id}")
    assert res_delete.status_code == 200
    res_check = client.get(f"/api/students/{student_id}")
    assert res_check.status_code == 404


def test_students_pagination_and_search_1000(client, db_session):
    import math
    from app.models.student import Student

    existing_count = db_session.query(Student).count()

    students = [
        Student(
            github_username=f"batch_student_{i:04d}",
            github_user_id=100000 + i,
            display_name=f"BatchStudent {i:04d}" if i % 2 == 0 else f"CoderBatch {i:04d}",
            profile_url=f"https://github.com/batch_student_{i:04d}",
            is_active=True,
        )
        for i in range(1000)
    ]
    db_session.bulk_save_objects(students)
    db_session.commit()

    expected_total = existing_count + 1000

    # Default page=1, limit=50
    res1 = client.get("/api/students")
    assert res1.status_code == 200
    d1 = res1.json()
    assert d1["total"] == expected_total
    assert d1["page"] == 1
    assert d1["limit"] == 50
    assert d1["pages"] == math.ceil(expected_total / 50)
    assert len(d1["items"]) == 50

    # Page 2 returns next 50 with no overlap
    res2 = client.get("/api/students?page=2&limit=50")
    assert res2.status_code == 200
    d2 = res2.json()
    assert len(d2["items"]) == 50
    ids1 = {s["id"] for s in d1["items"]}
    ids2 = {s["id"] for s in d2["items"]}
    assert ids1.isdisjoint(ids2)

    # Search filtering + pagination
    res_search = client.get("/api/students?q=CoderBatch&page=1&limit=25")
    assert res_search.status_code == 200
    ds = res_search.json()
    assert ds["total"] == 500
    assert ds["pages"] == 20
    assert len(ds["items"]) == 25

    # Invalid page / limit rejected (422)
    assert client.get("/api/students?page=0").status_code == 422
    assert client.get("/api/students?limit=200").status_code == 422

    # Out-of-range page returns empty items cleanly
    res_oob = client.get("/api/students?page=999&limit=50")
    assert res_oob.status_code == 200
    assert res_oob.json()["items"] == []
    assert res_oob.json()["total"] == expected_total
