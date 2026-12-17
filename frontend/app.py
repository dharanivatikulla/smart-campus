import os
import requests
import streamlit as st

API = os.getenv("API_URL", "https://smart-campus-o3ou.onrender.com/api")
BRANCHES = ["", "CSE", "ECE", "EEE", "MECH", "CIVIL", "IT"]
SECTIONS = {
    "Announcements": ("announcement", {"faculty", "admin"}),
    "Events": ("event", {"faculty", "coordinator", "admin"}),
    "Placements": ("placement", {"faculty", "admin"}),
    "Lost and found": ("lostfound", {"student", "faculty", "coordinator", "admin"}),
    "Clubs": ("club", {"coordinator", "admin"}),
}

st.set_page_config(page_title="Smart Campus Connect", page_icon="🎓")


def call(method, path, **data):
    token = st.session_state.get("token")
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    try:
        r = requests.request(method, API + path, json=data or None, headers=headers, timeout=10)
        body = r.json()
    except (requests.RequestException, ValueError):
        st.error("Cannot reach the server. Is the backend running?")
        st.stop()
    if not r.ok:
        st.error(body.get("error", "Request failed"))
        return None
    return body


def login_page():
    login, register = st.tabs(["Log in", "Register"])
    with login, st.form("login"):
        email = st.text_input("College email")
        password = st.text_input("Password", type="password")
        if st.form_submit_button("Log in"):
            res = call("POST", "/login", email=email, password=password)
            if res:
                st.session_state.update(res)
                st.rerun()
    with register, st.form("register"):
        data = {
            "name": st.text_input("Name"),
            "email": st.text_input("College email"),
            "password": st.text_input("Password (8+ characters)", type="password"),
            "branch": st.selectbox("Branch", BRANCHES[1:]),
            "year": st.selectbox("Year", [1, 2, 3, 4]),
            "cgpa": st.number_input("CGPA", 0.0, 10.0, 7.0),
        }
        if st.form_submit_button("Register") and call("POST", "/register", **data):
            st.success("Registered. Now log in.")


def new_post(kind):
    with st.expander("Add new"), st.form(f"new-{kind}", clear_on_submit=True):
        data = {"title": st.text_input("Title"), "details": st.text_area("Details")}
        if kind in ("event", "placement"):
            data["date"] = str(st.date_input("Event date" if kind == "event" else "Last date to apply"))
        if kind in ("event", "lostfound"):
            data["location"] = st.text_input("Location")
        if kind in ("announcement", "event", "placement"):
            data["branch"] = st.selectbox("Branch (blank = all)", BRANCHES)
            data["year"] = st.selectbox("Year (0 = all)", [0, 1, 2, 3, 4])
        if kind == "placement":
            data["minCgpa"] = st.number_input("Minimum CGPA", 0.0, 10.0, 0.0)
        if st.form_submit_button("Post") and call("POST", f"/posts/{kind}", **data):
            st.success("Posted")


def show(post, kind):
    with st.container(border=True):
        st.subheader(post["title"])
        st.text(post["details"])
        info = [post.get("date"), post.get("location"), (post.get("owner") or {}).get("name")]
        st.caption(" | ".join(x for x in info if x))
        pid = post["_id"]
        if kind in ("club", "event"):
            st.write(f"Members: {post['memberCount']}")
            label = "Join club" if kind == "club" else "Register"
            if post["joined"]:
                st.success("You are in")
            elif st.button(label, key=f"join-{pid}") and call("POST", f"/posts/{pid}/join"):
                st.rerun()
        if kind == "lostfound":
            if post["resolved"]:
                st.success("Resolved")
            elif post["mine"] and st.button("Mark resolved", key=f"res-{pid}"):
                if call("PATCH", f"/posts/{pid}/resolve"):
                    st.rerun()
        if post["mine"] and st.button("Delete", key=f"del-{pid}"):
            if call("DELETE", f"/posts/{pid}"):
                st.rerun()


st.title("Smart Campus Connect")
if "token" not in st.session_state:
    login_page()
    st.stop()

user = st.session_state["user"]
st.sidebar.write(f"{user['name']} ({user['role']})")
page = st.sidebar.radio("Section", list(SECTIONS))
if st.sidebar.button("Log out"):
    st.session_state.clear()
    st.rerun()
if user["role"] == "admin":
    with st.sidebar.form("role"):
        email = st.text_input("User email")
        role = st.selectbox("New role", ["student", "faculty", "coordinator", "admin"])
        if st.form_submit_button("Change role") and call("PATCH", "/users/role", email=email, role=role):
            st.success("Role updated")

kind, creators = SECTIONS[page]
st.header(page)
if user["role"] in creators:
    new_post(kind)
search = st.text_input("Search").lower()
posts = call("GET", f"/posts/{kind}") or []
found = [p for p in posts if search in (p["title"] + p["details"]).lower()]
if not found:
    st.info("Nothing here yet.")
for p in found:
    show(p, kind)
