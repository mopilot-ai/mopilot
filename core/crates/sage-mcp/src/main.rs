//! sage-mcp's executable: a harness starts it as a stdio MCP server, with the tool socket and its token in the environment;
//! on Windows, Chrome starts it as the native messaging host of MoPilot's extension, with the extension's origin (#6672).

fn main() {
    if let Some(origin) =
        std::env::args_os().nth(1).and_then(|a| a.into_string().ok()).filter(|a| a.starts_with(sage_mcp::chrome_host::ORIGIN))
    {
        return sage_mcp::chrome_host::run(&origin);
    }
    let env = |name: &str| std::env::var(name).ok();
    let code = sage_mcp::run(env, std::io::stdin(), std::io::stdout(), &mut std::io::stderr(), sage_mcp::Ids::current(), sage_mcp::connect);
    std::process::exit(code);
}
