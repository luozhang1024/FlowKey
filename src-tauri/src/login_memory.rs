//! Persist only Windows-account-bound ciphertext in the webview's preferences.
#[tauri::command]
pub fn seal_login_password(password: String) -> Result<String, String> {
    if password.len() > 1024 {
        return Err("密码长度超出限制".into());
    }
    crate::secrets::protect(&password)
}

#[tauri::command]
pub fn unseal_login_password(sealed: String) -> Result<String, String> {
    if sealed.len() > 16384 {
        return Err("已保存的凭据无效".into());
    }
    crate::secrets::unprotect(&sealed)
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn remember_password_round_trip_and_invalid_ciphertext() {
        let password = "fixture-password-1234".to_string();
        let sealed = super::seal_login_password(password.clone()).unwrap();
        assert!(!sealed.contains(&password));
        assert_eq!(super::unseal_login_password(sealed).unwrap(), password);
        assert!(super::unseal_login_password("invalid".into()).is_err());
    }
}
