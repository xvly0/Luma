#[allow(
    non_snake_case,
    non_upper_case_globals,
    non_camel_case_types,
    dead_code,
    clippy::all
)]
pub mod Microsoft {
    pub mod Web {
        pub mod WebView2 {
            pub mod Win32 {
                mod embedded_loader {
                    use std::ffi::OsStr;
                    use std::fs;
                    use std::os::windows::ffi::OsStrExt;
                    use std::path::PathBuf;
                    use std::sync::OnceLock;
                    use windows::Win32::Foundation::HMODULE;
                    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
                    use windows_core::{PCSTR, PCWSTR};

                    #[cfg(target_arch = "x86_64")]
                    static DLL_BYTES: &[u8] = include_bytes!("../x64/WebView2Loader.dll");
                    #[cfg(target_arch = "x86")]
                    static DLL_BYTES: &[u8] = include_bytes!("../x86/WebView2Loader.dll");
                    #[cfg(target_arch = "aarch64")]
                    static DLL_BYTES: &[u8] = include_bytes!("../arm64/WebView2Loader.dll");

                    static MODULE_HANDLE: OnceLock<usize> = OnceLock::new();

                    fn dll_target_path() -> PathBuf {
                        let base = std::env::var_os("LOCALAPPDATA")
                            .map(PathBuf::from)
                            .unwrap_or_else(std::env::temp_dir);
                        base.join("Luma").join("WebView2Loader-0.39.1.dll")
                    }

                    fn ensure_module() -> HMODULE {
                        let raw = *MODULE_HANDLE.get_or_init(|| {
                            let path = dll_target_path();
                            let needs_write = fs::metadata(&path)
                                .map(|m| m.len() != DLL_BYTES.len() as u64)
                                .unwrap_or(true);
                            if needs_write {
                                if let Some(parent) = path.parent() {
                                    let _ = fs::create_dir_all(parent);
                                }
                                let tmp = path.with_extension("dll.tmp");
                                if fs::write(&tmp, DLL_BYTES).is_ok() {
                                    let _ = fs::rename(&tmp, &path);
                                } else {
                                    let _ = fs::write(&path, DLL_BYTES);
                                }
                            }
                            let wide: Vec<u16> = OsStr::new(path.as_os_str())
                                .encode_wide()
                                .chain(std::iter::once(0))
                                .collect();
                            let h = unsafe { LoadLibraryW(PCWSTR(wide.as_ptr())) }
                                .expect("Impossibile caricare WebView2Loader incorporato");
                            h.0 as usize
                        });
                        HMODULE(raw as *mut core::ffi::c_void)
                    }

                    pub unsafe fn resolve_symbol(name_nul: &'static [u8]) -> Option<*const core::ffi::c_void> {
                        let h = ensure_module();
                        let proc = GetProcAddress(h, PCSTR(name_nul.as_ptr()))?;
                        Some(proc as *const core::ffi::c_void)
                    }
                }

                mod windows_core {
                    macro_rules! link_webview2 {
                        ($library:literal $abi:literal fn $name:ident ($($arg:ident : $ty:ty),* $(,)?) -> $ret:ty) => (
                            #[allow(non_snake_case)]
                            pub unsafe fn $name($($arg: $ty),*) -> $ret {
                                type FnPtr = unsafe extern $abi fn($($ty),*) -> $ret;
                                static CACHED: ::std::sync::OnceLock<Option<usize>> = ::std::sync::OnceLock::new();
                                let addr = *CACHED.get_or_init(|| {
                                    crate::Microsoft::Web::WebView2::Win32::embedded_loader::resolve_symbol(concat!(stringify!($name), "\0").as_bytes())
                                        .map(|p| p as usize)
                                });
                                match addr {
                                    Some(p) => {
                                        let func: FnPtr = ::core::mem::transmute(p);
                                        func($($arg),*)
                                    }
                                    None => ::windows_core::HRESULT(-2147467259i32), // E_FAIL
                                }
                            }
                        )
                    }

                    pub(crate) use ::windows_core::*;
                    pub(crate) use link_webview2 as link;
                }

                include!("bindings.rs");
            }
        }
    }
}

pub mod declared_interfaces;
