{ name ? "example" }:  



let
  name' = "it's ${name}";
  script = ''
    echo "first"  


    echo "''${HOME} ${name'}"
  '';  


in { inherit script; }


