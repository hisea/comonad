// A small Rust file for Comonad's tests.

fn greet(name: &str) -> String {
    format!("Hello, {name}!")
}

fn main() {
    let name = "reader";
    println!("{}", greet(name));
    println!("{}", greet("agent"));
}
