variable "name" {
  type    = string 
  default = "example"
}



source "null" "example" {
  communicator = "none"  
}


build {
  sources = ["source.null.example"]
  provisioner "shell-local" {
    inline = [<<EOF
echo "first"  


echo "last"
EOF
    ]
  }
}


