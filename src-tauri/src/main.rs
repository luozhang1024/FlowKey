#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    edge_switch_lib::flowkey::run();
}
