
// ================================
// LOGIN
// ================================

const loginForm = document.getElementById("loginForm");

if (loginForm) {
    loginForm.addEventListener("submit", function(event) {
        event.preventDefault();

        const username = document.getElementById("username").value.trim();

        if (username === "") {
            alert("Please enter your username!");
            return;
        }

        localStorage.setItem("adminUsername", username);
        window.location.href = "dashboard.html";
    });
}


// ================================
// DASHBOARD USERNAME
// ================================

const adminName = document.getElementById("adminName");

if (adminName) {
    const username = localStorage.getItem("adminUsername");

    if (!username) {
        window.location.href = "index.html";
    } else {
        adminName.textContent = username;
    }
}


// ================================
// LOGOUT CONFIRMATION MODAL
// ================================

const logoutButton = document.getElementById("logoutButton");
const logoutModal = document.getElementById("logoutModal");
const cancelLogout = document.getElementById("cancelLogout");
const confirmLogout = document.getElementById("confirmLogout");

if (logoutButton && logoutModal && cancelLogout && confirmLogout) {

    // Tampilkan modal saat tombol Logout diklik
    logoutButton.addEventListener("click", function(event) {
        event.preventDefault();
        logoutModal.classList.add("show");
    });

    // Batalkan logout
    cancelLogout.addEventListener("click", function() {
        logoutModal.classList.remove("show");
    });

    // Konfirmasi logout
    confirmLogout.addEventListener("click", function() {
        localStorage.removeItem("adminUsername");
        window.location.href = "index.html";
    });

    // Tutup modal jika klik area luar modal
    logoutModal.addEventListener("click", function(event) {
        if (event.target === logoutModal) {
            logoutModal.classList.remove("show");
        }
    });

}

// WELCOME USER
const adminUsername = localStorage.getItem("adminUsername");

const welcomeMessage = document.getElementById("welcomeMessage");

if (welcomeMessage) {
    if (adminUsername) {
        const displayName = adminUsername.charAt(0).toUpperCase() + adminUsername.slice(1);
        welcomeMessage.textContent = `Welcome back, ${displayName}!`;
    } else {
        welcomeMessage.textContent = "Welcome back!";
    }
}